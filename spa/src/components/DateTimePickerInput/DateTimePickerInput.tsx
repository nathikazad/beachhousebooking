import 'rsuite/dist/rsuite-no-reset.min.css';
import { DatePicker, Stack } from 'rsuite';
import format from 'date-fns/format';
import styles from './DateTimePickerInput.module.css';
import React, { useEffect, useMemo, useState } from 'react';
import { getDateAvailability } from '../../utils/serverCommunicator';

type AvailabilityMap = Record<string, Record<string, Record<string, boolean>>>;

interface DateTimePickerInputProps {
  label: string;
  onChange?: (name: string, value: string | null) => void;
  name?: string;
  value?: string | null;
  defaultValue?: Date | null;
  className?: string;
  cleanable?: boolean;
  showTime?: boolean;
  bottomEnd?: boolean;
  readOnly?: boolean;
  minDate?: number | Date;
  maxDate?: number | Date;
  properties?: string;
  checkAvailability?: string;
  onConfirmed?: () => void;
  bookingId?: number
}

export default function DateTimePickerInput(props: DateTimePickerInputProps) {
  const {
    properties, checkAvailability, label, onChange, name, value, className,
    cleanable, showTime, bottomEnd, readOnly, defaultValue, onConfirmed, bookingId,
  } = props;
  // A supplied value can be cleared to undefined. Only a picker without a
  // value prop delegates selection to RSuite.
  const date = useMemo(() => value ? new Date(value) : null, [value]);
  const [openDate, setOpenDate] = useState<Date | null>(null);
  const [availabilityMap, setAvailabilityMap] = useState<AvailabilityMap>();
  const month = openDate?.getMonth();
  const year = openDate?.getFullYear();
  const checkCalendar = !!checkAvailability && !readOnly;

  useEffect(() => {
    setAvailabilityMap(undefined);
    if (!checkCalendar || !properties || month === undefined || year === undefined) return;
    let current = true;
    getDateAvailability(properties, month + 1, year, bookingId).then(
      (data) => { if (current) setAvailabilityMap(data ?? {}); },
      () => { if (current) setAvailabilityMap({}); },
    );
    return () => { current = false; };
  }, [checkCalendar, properties, month, year, bookingId]);

  const timeFormat = showTime === false ? "" : " hh:mmaa";
  return (
    <Stack spacing={10} direction="column" className={`${className} laptop-up:[&_.rs-stack-item]:w-full `}>
      <DatePicker
        renderCell={(date) => {
          const day = date.getDate();
          const month = date.getMonth() + 1;
          let dayString = day < 10 ? `0${day}` : day.toString();
          if (availabilityMap && Object.entries(availabilityMap).length) {
            const availableDay = availabilityMap[month]?.[dayString];
            if (availableDay) {
              let availablehours = Object.values(availableDay).filter(
                (h) => !!h
              );

              if (!availablehours.length) {
                return (
                  <div className="flex flex-col items-center !line-through">
                    <span>{day}</span>
                  </div>
                );
              } else if (availablehours.length < 24) {
                return (
                  <div className="flex flex-col items-center">
                    <span>{day}</span>{" "}
                    <span className="h-[6px] w-[6px] rounded-full bg-orange-400"></span>
                  </div>
                );
              } else {
                return (
                  <div className="flex flex-col items-center">
                    <span>{day}</span>{" "}
                    <span className="h-[6px] w-[6px] rounded-full bg-success"></span>
                  </div>
                );
              }
            }
          }
          return day;
        }}
        onOpen={() => setOpenDate(date ?? defaultValue ?? new Date())}
        onClose={() => setOpenDate(null)}
        onChangeCalendarDate={(next) => setOpenDate((open) => open && next)}
        format={`dd/MM/yy${timeFormat}`}
        shouldDisableHour={(hour, date) => {
          const dayNumber = date.getDate();

          if (availabilityMap && Object.entries(availabilityMap).length) {
            let dayString =
              dayNumber < 10 ? `0${dayNumber}` : dayNumber.toString();
            let monthString = `${date.getMonth() + 1}`;
            let hourString = `${hour}`;
            let availableHour =
              availabilityMap[monthString]?.[dayString]?.[hourString];
            return !availableHour;
          }
          return false;
        }}
        renderValue={(value) => {
          const currentYear = new Date().getFullYear();
          const year = value.getFullYear();
          if (year === currentYear) {
            return format(value, `MMM d${timeFormat}`);
          }
          return format(value, `dd/MM/yy${timeFormat}`);
        }}
        block
        value={"value" in props ? date : undefined}
        appearance="subtle"
        placeholder={`${label}`}
        caretAs={date === null ? undefined : "div"}
        onChange={(value) => {
          if (name && !readOnly) onChange?.(name, value ? value.toISOString() : null);
        }}
        cleanable={cleanable ? true : false}
        placement={
          label === "End Date" || !!bottomEnd ? "bottomEnd" : "bottomStart"
        }
        preventOverflow
        className={`${styles.customDatePicker} ${styles.customDatePickerInput} ${styles.customDatePickerPlaceholderText}  h-14 laptop-up:h-[52px] `}
        readOnly={readOnly}
        defaultValue={defaultValue}
        loading={!!openDate && checkCalendar && !!properties && !availabilityMap}
        onOk={() => {
          onConfirmed && onConfirmed();
        }}
      />
    </Stack>
  );
}
