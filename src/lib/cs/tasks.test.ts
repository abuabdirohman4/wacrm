import { describe, expect, it } from 'vitest';
import type { Tag } from '@/types';
import {
  addDaysWibDate,
  buildBuyerOriginReport,
  buildWaMeUrl,
  DEFAULT_ORIGIN_SORT,
  filterFollowupContacts,
  filterProspectContacts,
  filterTestimoniContacts,
  filterUnpaidContacts,
  formatRupiah,
  getContactStageTag,
  getOfferedTags,
  getTestimoniCutoffDateWib,
  getTestimoniCutoffIso,
  getTodayWibDate,
  hasAnyStage,
  isFollowupDue,
  isOfferedTagName,
  isTestimoniOrderDue,
  parseStageFromTagName,
  sortBuyerOriginRows,
  type CsContact,
} from './tasks';

function makeTag(id: string, name: string, color = '#22c55e'): Tag {
  return {
    id,
    user_id: 'u-1',
    name,
    color,
    created_at: '2026-12-01T00:00:00Z',
  };
}

function makeContact(
  id: string,
  overrides: Partial<CsContact> = {}
): CsContact {
  return {
    id,
    user_id: 'u-1',
    account_id: 'acc-1',
    phone: '+628123456789',
    name: `Pelanggan ${id}`,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    tags: [],
    ...overrides,
  };
}

describe('parseStageFromTagName & pengenalan tag tahap', () => {
  it('mengenali tahap 1 sampai 5 dari awalan angka + spasi', () => {
    expect(parseStageFromTagName('1 tanya belum order')).toBe(1);
    expect(parseStageFromTagName('2 checkout ditinggal')).toBe(2);
    expect(parseStageFromTagName('3 order belum dibayar')).toBe(3);
    expect(parseStageFromTagName('4 janji bayar')).toBe(4);
    expect(parseStageFromTagName('5 lunas')).toBe(5);
  });

  it('menolak tag di luar pola ^([1-5]) ', () => {
    expect(parseStageFromTagName('0 draft')).toBeNull();
    expect(parseStageFromTagName('6 selesai')).toBeNull();
    expect(parseStageFromTagName('12 lunas')).toBeNull();
    expect(parseStageFromTagName('5lunas')).toBeNull();
    expect(parseStageFromTagName(' 5 lunas')).toBeNull();
    expect(parseStageFromTagName('ditawari Dompet Berdua')).toBeNull();
  });

  it('mengambil tag tahap tertinggi dan mengenali tag ditawari', () => {
    const t3 = makeTag('t3', '3 order belum dibayar');
    const t5 = makeTag('t5', '5 lunas');
    const offered = makeTag('to1', 'ditawari Dompet Berdua');

    expect(hasAnyStage([t3, offered], [2, 3, 4])).toBe(true);
    expect(hasAnyStage([offered], [1, 2, 3, 4, 5])).toBe(false);
    expect(getContactStageTag([t3, t5, offered])).toEqual({
      stage: 5,
      tag: t5,
    });
    expect(isOfferedTagName('ditawari Dompet Berdua')).toBe(true);
    expect(isOfferedTagName('ditawari')).toBe(false);
    expect(getOfferedTags([t5, offered])).toEqual([offered]);
  });
});

describe('logika tanggal WIB (batas hari ini WIB & batas 7 hari)', () => {
  it('menghitung batas hari ini WIB dengan benar saat pergantian hari UTC vs WIB', () => {
    // 2026-12-08 16:59:59 UTC = 2026-12-08 23:59:59 WIB (masih 8 Des di WIB)
    const beforeMidnightWib = new Date('2026-12-08T16:59:59.000Z');
    expect(getTodayWibDate(beforeMidnightWib)).toBe('2026-12-08');

    // 2026-12-08 17:00:00 UTC = 2026-12-09 00:00:00 WIB (sudah 9 Des di WIB)
    const atMidnightWib = new Date('2026-12-08T17:00:00.000Z');
    expect(getTodayWibDate(atMidnightWib)).toBe('2026-12-09');
  });

  it('menambah hari dalam WIB untuk tombol cepat follow-up (Besok, 3 hari, 7 hari)', () => {
    // 2026-12-28 20:00 UTC = 2026-12-29 03:00 WIB
    const now = new Date('2026-12-28T20:00:00.000Z');
    expect(addDaysWibDate(1, now)).toBe('2026-12-30');
    expect(addDaysWibDate(3, now)).toBe('2027-01-01');
    expect(addDaysWibDate(7, now)).toBe('2027-01-05');
  });

  it('mengevaluasi followup_at <= hari ini (WIB)', () => {
    // Hari ini WIB = 2026-12-08 (pukul 08:00 pagi WIB)
    const morningWib = new Date('2026-12-08T01:00:00.000Z');
    expect(isFollowupDue('2026-12-07', morningWib)).toBe(true);
    expect(isFollowupDue('2026-12-08', morningWib)).toBe(true);
    expect(isFollowupDue('2026-12-09', morningWib)).toBe(false);
    expect(isFollowupDue(null, morningWib)).toBe(false);
  });

  it('menghitung batas 7 hari untuk minta testimoni dalam WIB', () => {
    // Hari ini WIB = 2026-12-08 08:00 WIB -> batas 7 hari = akhir 2026-12-01 WIB
    const morningWib = new Date('2026-12-08T01:00:00.000Z');
    expect(getTestimoniCutoffDateWib(morningWib)).toBe('2026-12-01');
    expect(getTestimoniCutoffIso(morningWib)).toBe(
      '2026-12-01T23:59:59.999+07:00'
    );

    // Order siang/malam pada 1 Des WIB sudah genap 7 hari saat CS buka pagi 8 Des WIB
    expect(isTestimoniOrderDue('2026-12-01T14:30:00+07:00', morningWib)).toBe(
      true
    );
    expect(isTestimoniOrderDue('2026-12-01T23:59:59+07:00', morningWib)).toBe(
      true
    );
    // Order pada 2 Des 00:00 WIB baru 6 hari -> belum masuk daftar
    expect(isTestimoniOrderDue('2026-12-02T00:00:00+07:00', morningWib)).toBe(
      false
    );
    expect(isTestimoniOrderDue(null, morningWib)).toBe(false);
  });
});

describe('filter daftar tugas CS, tautan WA, dan laporan Asal pembeli', () => {
  const now = new Date('2026-12-08T01:00:00.000Z'); // 2026-12-08 08:00 WIB
  const tag2 = makeTag('t2', '2 checkout ditinggal');
  const tag4 = makeTag('t4', '4 janji bayar');
  const tag5 = makeTag('t5', '5 lunas');

  it('mengurutkan daftar Belum bayar, Follow-up, Minta testimoni, dan Calon pembeli sesuai aturan', () => {
    const c1 = makeContact('c1', {
      tags: [tag4],
      order_at: '2026-12-05T03:00:00Z',
      followup_at: '2026-12-08',
    });
    const c2 = makeContact('c2', {
      tags: [tag2],
      order_at: '2026-12-03T03:00:00Z',
      followup_at: '2026-12-06',
    });
    const c3 = makeContact('c3', {
      tags: [tag5],
      order_at: '2026-11-29T10:00:00+07:00',
      order_total: 250000,
      testimoni_status: null,
      utm_source: 'meta',
      utm_campaign: 'desember',
      utm_content: 'video-a',
    });
    const c4 = makeContact('c4', {
      tags: [tag5],
      order_at: '2026-12-01T20:00:00+07:00',
      order_total: 150000,
      testimoni_status: 'diminta',
      utm_source: 'meta',
      utm_campaign: 'desember',
      utm_content: 'video-a',
    });
    const c5 = makeContact('c5', {
      tags: [tag5],
      order_at: '2026-11-30T10:00:00+07:00',
      order_total: 300000,
      testimoni_status: null,
    });

    const all = [c1, c2, c3, c4, c5];

    expect(filterUnpaidContacts(all).map((c) => c.id)).toEqual(['c2', 'c1']);
    expect(filterFollowupContacts(all, now).map((c) => c.id)).toEqual([
      'c2',
      'c1',
    ]);
    expect(filterTestimoniContacts(all, now).map((c) => c.id)).toEqual([
      'c3',
      'c5',
    ]);
    expect(filterProspectContacts(all).map((c) => c.id)).toEqual([
      'c4',
      'c5',
      'c3',
    ]);
  });

  it('membentuk URL wa.me tanpa tanda + dan format Rupiah bertitik', () => {
    expect(buildWaMeUrl('+62 812-3456-7890')).toBe('https://wa.me/6281234567890');
    expect(buildWaMeUrl('')).toBeNull();
    expect(formatRupiah(1250000)).toBe('Rp 1.250.000');
    expect(formatRupiah(0)).toBe('Rp 0');
  });

  it('mengelompokkan laporan Asal pembeli per utm_campaign + utm_content dan mengurutkan Lunas terbanyak', () => {
    const rows = sortBuyerOriginRows(
      buildBuyerOriginReport(
        [
          makeContact('a1', {
            tags: [tag5],
            order_total: 200000,
            utm_source: 'ig',
            utm_campaign: 'akhir-tahun',
            utm_content: 'reels-1',
          }),
          makeContact('a2', {
            tags: [tag2],
            order_total: 500000, // belum lunas -> tidak dihitung omzet lunas
            utm_source: 'ig',
            utm_campaign: 'akhir-tahun',
            utm_content: 'reels-1',
          }),
          makeContact('b1', {
            tags: [tag5],
            order_total: 350000,
          }),
          makeContact('b2', {
            tags: [tag5],
            order_total: 150000,
          }),
        ],
        '(tanpa UTM)'
      ),
      DEFAULT_ORIGIN_SORT
    );

    expect(rows).toEqual([
      {
        campaign: '(tanpa UTM)',
        content: '(tanpa UTM)',
        source: '(tanpa UTM)',
        contacts: 2,
        paid: 2,
        conversion: 100,
        revenue: 500000,
      },
      {
        campaign: 'akhir-tahun',
        content: 'reels-1',
        source: 'ig',
        contacts: 2,
        paid: 1,
        conversion: 50,
        revenue: 200000,
      },
    ]);
  });
});
