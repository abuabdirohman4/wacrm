import { describe, expect, it } from 'vitest';
import { DEFAULT_CONTACT_SORT, nextContactSort } from './sort';

describe('nextContactSort', () => {
  it('starts a new text column ascending', () => {
    expect(nextContactSort(DEFAULT_CONTACT_SORT, 'name')).toEqual({ column: 'name', ascending: true });
  });
  it('flips the active column', () => {
    expect(nextContactSort({ column: 'name', ascending: true }, 'name')).toEqual({ column: 'name', ascending: false });
  });
  it('starts the date column newest first', () => {
    expect(nextContactSort({ column: 'name', ascending: true }, 'created_at')).toEqual({ column: 'created_at', ascending: false });
  });
});
