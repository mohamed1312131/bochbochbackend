// 85 TND = 85000 millimes
// All amounts stored as INTEGER millimes in DB — no floating point errors

export const toMillimes = (tnd: number): number => Math.round(tnd * 1000)
export const fromMillimes = (millimes: number): number => millimes / 1000