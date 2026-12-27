export const REFLECTION_TIME_ZONE = 'America/New_York';
export const REFLECTION_CLOSE_HOUR = 16;
export const REFLECTION_READY_DELAY_MINUTES = 30;

type CalendarDate = {
  year: number;
  month: number;
  day: number;
};

type LocalDateTime = CalendarDate & {
  hour: number;
  minute: number;
};

export type ReflectionPeriod = {
  start: string;
  end: string;
};

const NEW_YORK_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: REFLECTION_TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function localParts(date: Date): LocalDateTime & { second: number } {
  const values = new Map(
    NEW_YORK_PARTS.formatToParts(date).map((part) => [part.type, part.value])
  );
  return {
    year: Number(values.get('year')),
    month: Number(values.get('month')),
    day: Number(values.get('day')),
    hour: Number(values.get('hour')),
    minute: Number(values.get('minute')),
    second: Number(values.get('second')),
  };
}

function shiftCalendarDate(date: CalendarDate, days: number): CalendarDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days, 12));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function newYorkDateTimeToUtc(input: LocalDateTime) {
  const desiredAsUtc = Date.UTC(
    input.year,
    input.month - 1,
    input.day,
    input.hour,
    input.minute
  );
  let timestamp = desiredAsUtc;

  // Noon/close timestamps are unambiguous. Iteration also handles DST offsets
  // without hard-coding whether New York is UTC-4 or UTC-5.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const actual = localParts(new Date(timestamp));
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute
    );
    const correction = desiredAsUtc - actualAsUtc;
    if (correction === 0) break;
    timestamp += correction;
  }
  return new Date(timestamp);
}

function closeForDate(date: CalendarDate) {
  return newYorkDateTimeToUtc({
    ...date,
    hour: REFLECTION_CLOSE_HOUR,
    minute: 0,
  });
}

export function getLatestCompletedReflectionPeriod(
  now = new Date()
): ReflectionPeriod {
  const local = localParts(now);
  const today = { year: local.year, month: local.month, day: local.day };
  const afterClose = local.hour >= REFLECTION_CLOSE_HOUR;
  const endDate = afterClose ? today : shiftCalendarDate(today, -1);
  const startDate = shiftCalendarDate(endDate, -1);
  return {
    start: closeForDate(startDate).toISOString(),
    end: closeForDate(endDate).toISOString(),
  };
}

export function getCompletedReflectionPeriods(
  now = new Date(),
  lookbackDays = 7
): ReflectionPeriod[] {
  const boundedLookback = Math.max(1, Math.min(Math.trunc(lookbackDays), 30));
  const latest = getLatestCompletedReflectionPeriod(now);
  const latestEnd = localParts(new Date(latest.end));
  const latestEndDate = {
    year: latestEnd.year,
    month: latestEnd.month,
    day: latestEnd.day,
  };
  const periods = Array.from({ length: boundedLookback }, (_, index) => {
    const endDate = shiftCalendarDate(latestEndDate, -index);
    return {
      start: closeForDate(shiftCalendarDate(endDate, -1)).toISOString(),
      end: closeForDate(endDate).toISOString(),
    };
  });
  return periods.reverse();
}

export function getNextReflectionReadyAt(now = new Date()) {
  const local = localParts(now);
  const today = { year: local.year, month: local.month, day: local.day };
  const readyMinutes =
    REFLECTION_CLOSE_HOUR * 60 + REFLECTION_READY_DELAY_MINUTES;
  const currentMinutes = local.hour * 60 + local.minute;
  const readyDate = currentMinutes < readyMinutes
    ? today
    : shiftCalendarDate(today, 1);
  return newYorkDateTimeToUtc({
    ...readyDate,
    hour: REFLECTION_CLOSE_HOUR,
    minute: REFLECTION_READY_DELAY_MINUTES,
  }).toISOString();
}
