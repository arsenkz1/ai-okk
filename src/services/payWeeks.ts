/**
 * The pay periods of the payroll spreadsheet. A week runs from Tuesday to
 * Monday and never crosses a month: "01-05 октябрь", "06-12 октябрь",
 * "15-21 сентябрь", "22-30 сентябрь". The last one shows that a stub of a few
 * days is paid with its neighbour, while the five days of 1-5 October are a
 * period of their own.
 *
 * No imports: the Mini App page uses it too.
 */

export interface PayWeek {
  /** `YYYY-MM-DD`, both inclusive. */
  from: string;
  to: string;
  /** Monday to Saturday, as the sheet counts them. */
  workdays: number;
}

const TUESDAY = 2;
const SUNDAY = 0;
const MIN_WEEK_DAYS = 4;

/** `month` is 1 to 12. */
export function payWeeks({ year, month }: { year: number; month: number }): PayWeek[] {
  const weekday = (day: number): number => new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();

  let spans: Array<{ from: number; to: number }> = [];
  for (let day = 1; day <= last; day += 1) {
    if (day === 1 || weekday(day) === TUESDAY) spans.push({ from: day, to: day });
    else spans[spans.length - 1].to = day;
  }
  const short = ({ from, to }: { from: number; to: number }): boolean => to - from + 1 < MIN_WEEK_DAYS;
  if (short(spans[0])) spans = [{ from: 1, to: spans[1].to }, ...spans.slice(2)];
  const tail = spans[spans.length - 1];
  if (short(tail)) spans = [...spans.slice(0, -2), { from: spans[spans.length - 2].from, to: tail.to }];

  const date = (day: number): string => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return spans.map(({ from, to }) => {
    let workdays = 0;
    for (let day = from; day <= to; day += 1) if (weekday(day) !== SUNDAY) workdays += 1;
    return { from: date(from), to: date(to), workdays };
  });
}

/** Plans are set for a month; a week gets its share by working days. */
export function weekPlans(monthPlan: number, weeks: readonly PayWeek[]): number[] {
  const total = weeks.reduce((sum, week) => sum + week.workdays, 0);
  return weeks.map((week) => Math.round((monthPlan * week.workdays) / total));
}
