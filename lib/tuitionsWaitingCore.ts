// lib/tuitionsWaitingCore.ts
//
// PR-42: the unpaid tutor dashboard's top-card title (pure, unit-tested in
// test:pr42). The count is the tutor feed's real total (lib/jobFeed tutorFeed),
// never inflated. Levels: 1 = their areas, 2 = their city, 3 = nearby cities
// (the feed's own fallback wording).

export function tuitionsWaitingTitle(a: { total: number; city: string | null; level: 1 | 2 | 3; fallback: string | null }): string {
  if (a.total <= 0) return 'No tuitions near you right now. New ones are posted every day.'
  if (a.level === 3) return a.fallback ?? `${a.total} ${a.total === 1 ? 'tuition is' : 'tuitions are'} waiting for you nearby`
  const n = a.total
  return `${n} ${n === 1 ? 'tuition' : 'tuitions'}${a.city ? ` in ${a.city}` : ''} ${n === 1 ? 'is' : 'are'} waiting for you`
}
