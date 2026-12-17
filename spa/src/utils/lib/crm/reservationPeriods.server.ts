import { convertStringOnlyToProperty } from "../bookingType";
import { periodBounds, type Reservation } from "./bookingLinks";

// Use the actual occupancy periods, never the union of Stay and Event properties.
// Incomplete or unknown snapshots cannot cover a function.
export function periods(items: Reservation["periods"]) {
  try {
    return items.map((item) => {
      if (!Array.isArray(item.properties) || !item.properties.length || !periodBounds(item))
        throw new Error("Incomplete period");
      // Booking creates only one occupancy per property per period.
      const properties = Array.from(new Set(item.properties.map(convertStringOnlyToProperty)));
      return { ...item, properties };
    });
  } catch {
    return [];
  }
}

// Both coverage and availability use the same minimal projection of the
// latest Booking snapshot under its authenticated read policy.
export const reservationPeriods = `
      case when current_data->>'bookingType'='Event' and jsonb_typeof(current_data->'events')='array' then
        (select coalesce(jsonb_agg(jsonb_build_object(
          'name', item->>'eventName','properties',item->'properties','guests',item->'numberOfGuests',
          'start',item->>'startDateTime','end',item->>'endDateTime') order by position),'[]')
         from jsonb_array_elements(current_data->'events') with ordinality as e(item,position)
         where item->>'markForDeletion' is distinct from 'true')
      when current_data->>'bookingType'='Stay' then
        jsonb_build_array(jsonb_build_object('properties',current_data->'properties','guests',current_data->'numberOfGuests',
          'start',current_data->>'startDateTime','end',current_data->>'endDateTime'))
      else '[]'::jsonb end`;
