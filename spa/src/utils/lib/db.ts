import {
    BookingDB,
    getProperties,
    convertPropertiesForDb,
} from "./bookingType";
import { query, QueryExecutor } from "./helper";
import {
    BookingConflict,
    BookingOccupancyInput,
    BookingOccupancyStatus,
    normalizeBookingToOccupancies,
} from "./occupancy";
import { AuditedBookingConflict } from "./conflictAudit";
import {
    calculateFinancialTotals,
    extractBookingFinancials,
    stripFinancialData,
    validateBookingFinancials,
} from "./financials";
import {
    BookingReadResult,
    BookingReadRow,
    bookingReadResult,
} from "./bookingRead";
import { replaceFinancialRecords } from "./financialPersistence";
import {
    CheckInAuditDatabaseRow,
    CheckInAuditRow,
    buildCheckInAuditRow,
} from "./checkInAudit";

function toISOString(value: string | Date): string {
    return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

async function replaceBookingOccupancies(
    executor: QueryExecutor,
    bookingId: number,
    booking: BookingDB
) {
    const occupancies = normalizeBookingToOccupancies(booking);

    await executor.query(
        "DELETE FROM public.booking_occupancies WHERE booking_id = $1",
        [bookingId]
    );

    if (occupancies.length === 0) {
        return;
    }

    await executor.query(
        `
        INSERT INTO public.booking_occupancies(
            booking_id,
            event_key,
            event_name,
            property,
            starts_at,
            ends_at,
            status
        )
        SELECT
            $1,
            occupancy.event_key,
            occupancy.event_name,
            occupancy.property::public.property,
            occupancy.starts_at,
            occupancy.ends_at,
            occupancy.status::public.status
        FROM jsonb_to_recordset($2::jsonb) AS occupancy(
            event_key text,
            event_name text,
            property text,
            starts_at timestamptz,
            ends_at timestamptz,
            status text
        )`,
        [
            bookingId,
            JSON.stringify(
                occupancies.map((occupancy) => ({
                    event_key: occupancy.eventKey,
                    event_name: occupancy.eventName,
                    property: occupancy.property,
                    starts_at: occupancy.startsAt,
                    ends_at: occupancy.endsAt,
                    status: occupancy.status,
                }))
            ),
        ]
    );
}

async function replaceBookingFinancials(
    executor: QueryExecutor,
    bookingId: number,
    booking: BookingDB
) {
    await replaceFinancialRecords(
        executor,
        bookingId,
        extractBookingFinancials(booking)
    );
}

const BOOKING_READ_COLUMNS = `
    booking.id,
    CASE
        WHEN $2::boolean
            THEN to_jsonb(booking.json)
        ELSE jsonb_build_array(
            booking.json[array_upper(booking.json, 1)]
        )
    END AS history,
    coalesce(array_length(booking.json, 1), 0) AS history_count,
    coalesce(
        (
            SELECT jsonb_agg(
                jsonb_build_object(
                    'id', cost.id,
                    'property', cost.property,
                    'event_id', cost.event_id,
                    'item_type', cost.item_type,
                    'name', cost.name,
                    'amount', cost.amount
                )
                ORDER BY cost.id
            )
            FROM public.booking_cost_items cost
            WHERE cost.booking_id = booking.id
        ),
        '[]'::jsonb
    ) AS cost_items,
    coalesce(
        (
            SELECT jsonb_agg(
                jsonb_build_object(
                    'id', payment.id,
                    'amount', payment.amount,
                    'payment_method', payment.payment_method,
                    'payment_date', payment.payment_date,
                    'received_by', payment.received_by,
                    'details', payment.details
                )
                ORDER BY payment.payment_date, payment.id
            )
            FROM public.booking_payments payment
            WHERE payment.booking_id = booking.id
        ),
        '[]'::jsonb
    ) AS payments,
    (
        SELECT jsonb_build_object(
            'amount', deposit.amount,
            'payment_method', deposit.payment_method,
            'amount_returned', deposit.amount_returned,
            'date_returned', deposit.date_returned
        )
        FROM public.booking_security_deposits deposit
        WHERE deposit.booking_id = booking.id
    ) AS security_deposit`;

async function fetchBookingReadById(
    id: number,
    includeHistory: boolean,
    executor?: QueryExecutor
): Promise<BookingReadResult> {
    const rows = await query(
        `
        SELECT ${BOOKING_READ_COLUMNS}
        FROM public.bookings booking
        WHERE booking.id = $1`,
        [id, includeHistory],
        executor
    );
    if (rows.length === 0) {
        throw new Error("Booking not found");
    }

    return bookingReadResult(rows[0] as BookingReadRow);
}

async function fetchBookingReadByClientViewId(
    clientViewId: string,
    includeHistory: boolean
): Promise<BookingReadResult> {
    const rows = await query(
        `
        SELECT ${BOOKING_READ_COLUMNS}
        FROM public.bookings booking
        WHERE booking.client_view_id = $1`,
        [clientViewId, includeHistory]
    );
    if (rows.length === 0) {
        throw new Error("Booking not found");
    }

    return bookingReadResult(rows[0] as BookingReadRow);
}

export async function findBookingConflicts(
    booking: BookingDB,
    executor?: QueryExecutor
): Promise<BookingConflict[]> {
    const occupancies: BookingOccupancyInput[] =
        normalizeBookingToOccupancies(booking);

    if (occupancies.length === 0) {
        return [];
    }

    const rows = await query(
        `
        SELECT *
        FROM public.find_booking_conflicts($1::jsonb, $2::bigint)`,
        [JSON.stringify(occupancies), booking.bookingId ?? null],
        executor
    );

    return rows.map(
        (row: {
            conflict_booking_id: string | number;
            client_name: string;
            conflict_status: BookingOccupancyStatus;
            event_key: string;
            event_name: string;
            property: string;
            existing_starts_at: string | Date;
            existing_ends_at: string | Date;
            overlap_starts_at: string | Date;
            overlap_ends_at: string | Date;
        }): BookingConflict => ({
            bookingId: Number(row.conflict_booking_id),
            clientName: row.client_name,
            status: row.conflict_status,
            eventKey: row.event_key,
            eventName: row.event_name,
            property: row.property,
            existingStartsAt: toISOString(row.existing_starts_at),
            existingEndsAt: toISOString(row.existing_ends_at),
            overlapStartsAt: toISOString(row.overlap_starts_at),
            overlapEndsAt: toISOString(row.overlap_ends_at),
        })
    );
}

export async function fetchUpcomingBookingConflicts(
    executor?: QueryExecutor
): Promise<
    AuditedBookingConflict[]
> {
    const rows = await query(
        `
        SELECT *
        FROM public.audit_booking_conflicts(false, now())`,
        undefined,
        executor
    );

    return rows.map(
        (row: {
            first_booking_id: string | number;
            first_client_name: string;
            first_status: BookingOccupancyStatus;
            first_event_key: string;
            first_event_name: string;
            first_starts_at: string | Date;
            first_ends_at: string | Date;
            second_booking_id: string | number;
            second_client_name: string;
            second_status: BookingOccupancyStatus;
            second_event_key: string;
            second_event_name: string;
            second_starts_at: string | Date;
            second_ends_at: string | Date;
            property: string;
            overlap_starts_at: string | Date;
            overlap_ends_at: string | Date;
        }): AuditedBookingConflict => ({
            firstBooking: {
                bookingId: Number(row.first_booking_id),
                clientName: row.first_client_name,
                status: row.first_status,
                eventKey: row.first_event_key,
                eventName: row.first_event_name,
                startsAt: toISOString(row.first_starts_at),
                endsAt: toISOString(row.first_ends_at),
            },
            secondBooking: {
                bookingId: Number(row.second_booking_id),
                clientName: row.second_client_name,
                status: row.second_status,
                eventKey: row.second_event_key,
                eventName: row.second_event_name,
                startsAt: toISOString(row.second_starts_at),
                endsAt: toISOString(row.second_ends_at),
            },
            property: row.property,
            overlapStartsAt: toISOString(row.overlap_starts_at),
            overlapEndsAt: toISOString(row.overlap_ends_at),
        })
    );
}

// A blocking SELECT may wait for a newer version. Hydrate the child rows in
// a separate READ COMMITTED statement after the row lock has been acquired.
export async function lockCurrentBooking(
    client: QueryExecutor,
    bookingId: number,
    expectedRevision: number
): Promise<BookingDB | null> {
    const { rows } = await client.query(
        `SELECT status FROM public.bookings
         WHERE id = $1 AND array_length(json, 1) = $2::bigint
         FOR UPDATE`,
        [bookingId, expectedRevision]
    );
    if (!rows.length) return null;
    const { history, historyCount } = await fetchLatestBooking(bookingId, client);
    const latest = history[history.length - 1];
    if (historyCount !== expectedRevision || !latest || latest.status?.toLowerCase() !== rows[0].status) {
        return null;
    }
    return latest;
}

// The booking row (if any) is already locked. Every writer takes the same
// transaction locks in property order, including the old side of a move.
// Use persisted periods rather than the summary, which can include other venues.
export async function lockBookingInventory(
    client: QueryExecutor,
    bookingId: number | undefined,
    periods: BookingOccupancyInput[]
) {
    if (bookingId === undefined && !periods.length) return;
    const { rows } = await client.query(
        `SELECT pg_advisory_xact_lock(hashtext('booking.inventory'), hashtext(venue)),
                current_setting('transaction_isolation') AS isolation
         FROM (
             SELECT unnest($1::text[]) AS venue
             UNION
             SELECT property::text FROM public.booking_occupancies WHERE booking_id = $2
             ORDER BY venue
         ) AS affected`,
        [periods.map(period => period.property), bookingId ?? null]
    );
    // A transaction-wide snapshot could miss a committed competing hold
    // even after waiting. Never write in that case.
    if (rows.length && rows[0].isolation !== "read committed") {
        throw new Error("Booking inventory requires a READ COMMITTED transaction.");
    }
}

// The caller owns the transaction, row lock and availability decision.
export async function createBooking(
    booking: BookingDB,
    name: string,
    client: QueryExecutor
): Promise<number> {
    validateBookingFinancials(booking);
    const totals = calculateFinancialTotals(extractBookingFinancials(booking));

    const { rows } = await client.query(`
        INSERT INTO bookings(email, json, client_name, client_phone_number, referred_by, status, properties, check_in, check_out, created_at, updated_at, starred, total_cost, paid, outstanding, tax, after_tax_total, client_view_id)
        VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
        RETURNING id`,
        [
            name,
            [stripFinancialData(booking)],
            booking.client.name,
            booking.client.phone,
            booking.refferral,
            booking.status.toLocaleLowerCase(),
            convertPropertiesForDb(getProperties(booking)),
            booking.startDateTime,
            booking.endDateTime,
            booking.createdDateTime,
            booking.updatedDateTime,
            booking.starred ?? false,
            totals.totalCost,
            totals.paid,
            totals.outstanding,
            totals.tax,
            totals.afterTaxTotal,
            booking.clientViewId!
        ]);
    const bookingId = Number(rows[0].id);
    await replaceBookingOccupancies(client, bookingId, booking);
    await replaceBookingFinancials(client, bookingId, booking);
    return bookingId;
}

export async function updateBooking(
    lastBooking: BookingDB,
    id: number,
    client: QueryExecutor
) {
    validateBookingFinancials(lastBooking, true);
    const totals = calculateFinancialTotals(
        extractBookingFinancials(lastBooking)
    );
    const persistedSnapshot =
        lastBooking.encodingVersion >= 2
            ? stripFinancialData(lastBooking)
            : lastBooking;

    await client.query(`
      UPDATE bookings
        SET
          json = array_append(
            coalesce(json, array[]::jsonb[]),
            $2::jsonb
          ),
          client_name = $3,
          client_phone_number = $4,
          referred_by = $5,
          status = $6,
          properties = $7,
          updated_at = $8,
          check_in = $9,
          check_out = $10,
          starred = $11,
          total_cost = $12,
          paid = $13,
          outstanding = $14,
          tax = $15,
          after_tax_total = $16,
          client_view_id = $17,
          created_at = $18
        WHERE id = $1`,
        [id,
            JSON.stringify(persistedSnapshot),
            lastBooking.client.name,
            lastBooking.client.phone,
            lastBooking.refferral,
            lastBooking.status.toLocaleLowerCase(),
            convertPropertiesForDb(getProperties(lastBooking)),
            lastBooking.updatedDateTime,
            lastBooking.startDateTime,
            lastBooking.endDateTime,
            lastBooking.starred ?? false,
            totals.totalCost,
            totals.paid,
            totals.outstanding,
            totals.tax,
            totals.afterTaxTotal,
            lastBooking.clientViewId,
            lastBooking.createdDateTime
        ]);
    await replaceBookingOccupancies(client, id, lastBooking);
    await replaceBookingFinancials(client, id, lastBooking);
}

// Copy the stored snapshot directly. Legacy snapshots may contain money and
// version-two snapshots deliberately omit it. Neither should be re-encoded.
export async function appendHoldRelease(
    client: QueryExecutor,
    bookingId: number,
    change: Pick<BookingDB, "updatedBy" | "updatedDateTime"> & { status: "Inquiry" }
) {
    await client.query(
        `UPDATE public.bookings
         SET json = array_append(json, json[array_upper(json, 1)] || $2::jsonb),
             status = 'inquiry', updated_at = $3
         WHERE id = $1`,
        [bookingId, JSON.stringify(change), change.updatedDateTime]
    );
    await client.query("DELETE FROM public.booking_occupancies WHERE booking_id = $1", [bookingId]);
}

export async function fetchBooking(id: number): Promise<BookingDB[]> {
    return (await fetchBookingReadById(id, true)).history;
}

export async function fetchLatestBooking(
    id: number,
    executor?: QueryExecutor
): Promise<BookingReadResult> {
    return fetchBookingReadById(id, false, executor);
}

export async function fetchBookingByClientViewId(
    clientViewId: string
): Promise<BookingDB[]> {
    return (await fetchBookingReadByClientViewId(clientViewId, true)).history;
}

export async function fetchLatestBookingByClientViewId(
    clientViewId: string
): Promise<BookingReadResult> {
    return fetchBookingReadByClientViewId(clientViewId, false);
}

export async function fetchCheckInAudit(): Promise<CheckInAuditRow[]> {
    const rows = await query(
        `
        SELECT
          booking.id AS booking_id,
          booking.check_in,
          booking.client_name,
          booking.properties,
          booking.json[array_upper(booking.json, 1)]
            ->> 'bookingType' AS booking_type,
          totals.tax,
          totals.after_tax_total AS total,
          coalesce(
            (
              SELECT jsonb_agg(
                jsonb_build_object(
                  'property', cost.property,
                  'amount', cost.amount
                )
                ORDER BY cost.id
              )
              FROM public.booking_cost_items cost
              WHERE cost.booking_id = booking.id
                AND cost.item_type = 'cost'
            ),
            '[]'::jsonb
          ) AS cost_items,
          coalesce(
            jsonb_agg(
              jsonb_build_object(
                'id', payment.id,
                'amount', payment.amount,
                'paymentDate', payment.payment_date
              )
              ORDER BY payment.payment_date, payment.id
            ) FILTER (WHERE payment.id IS NOT NULL),
            '[]'::jsonb
          ) AS payments
        FROM public.bookings booking
        LEFT JOIN public.booking_financial_totals totals
          ON totals.booking_id = booking.id
        LEFT JOIN public.booking_payments payment
          ON payment.booking_id = booking.id
        WHERE booking.status = 'confirmed'
          AND booking.check_in IS NOT NULL
        GROUP BY
          booking.id,
          booking.check_in,
          booking.client_name,
          booking.properties,
          booking_type,
          totals.tax,
          totals.after_tax_total
        ORDER BY booking.check_in ASC, booking.id ASC`
    );

    return (rows as CheckInAuditDatabaseRow[]).map(buildCheckInAuditRow);
}
