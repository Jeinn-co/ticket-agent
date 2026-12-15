export const DAILY = 800

export function rentalFee(days: number): number {
  const fee = DAILY * days
  return days >= 7 ? Math.round(fee * 0.9) : fee
}

export function extensionFee(bookedDays: number, extraDays: number): number {
  return rentalFee(extraDays)
}
