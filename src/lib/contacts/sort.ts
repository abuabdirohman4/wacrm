export const CONTACT_SORT_COLUMNS = ['name', 'phone', 'email', 'company', 'created_at'] as const;
export type ContactSortColumn = (typeof CONTACT_SORT_COLUMNS)[number];
export interface ContactSort {
  column: ContactSortColumn;
  ascending: boolean;
}

export const DEFAULT_CONTACT_SORT: ContactSort = { column: 'created_at', ascending: false };

/** Click a header: a new column sorts ascending (dates: newest first), the same column flips. */
export function nextContactSort(current: ContactSort, column: ContactSortColumn): ContactSort {
  if (current.column === column) return { column, ascending: !current.ascending };
  return { column, ascending: column === 'created_at' ? false : true };
}
