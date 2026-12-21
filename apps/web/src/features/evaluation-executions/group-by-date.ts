const dayMs = 86_400_000;

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

/** The heading an execution sits under: relative for the last two weeks, a date after that. */
export const dateGroup = (createdAt: string, now: Date) => {
  const created = new Date(createdAt);
  const days = Math.round((startOfDay(now).getTime() - startOfDay(created).getTime()) / dayMs);
  if (days <= 0) {
    return 'Today';
  }
  if (days === 1) {
    return 'Yesterday';
  }
  if (days < 7) {
    return 'Earlier this week';
  }
  if (days < 14) {
    return 'Last week';
  }
  return created.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
};

/** Groups items already newest first, keeping the order. */
export const groupByDate = <T extends { created_at: string }>(items: T[], now: Date) => {
  const groups: { heading: string; items: T[] }[] = [];
  for (const item of items) {
    const heading = dateGroup(item.created_at, now);
    const last = groups.at(-1);
    if (last?.heading === heading) {
      last.items.push(item);
    } else {
      groups.push({ heading, items: [item] });
    }
  }
  return groups;
};
