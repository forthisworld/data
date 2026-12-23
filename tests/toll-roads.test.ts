import test from 'node:test';
import assert from 'node:assert/strict';
import type { FactBasis, TollRoad } from '../src/types';
import { estimateCumulativeRevenue, getDataGaps } from '../src/services/toll-road-analytics';

const last = new Date().getFullYear() - 2; // the last financial year that has certainly ended
const road = (years: number[], basis: FactBasis): TollRoad => ({
    id: 'x', slug: 'x', name: 'X', regionIds: ['r'], openedDate: `${last - 2}-04`, sources: [],
    annualRevenue: years.map(year => ({ year, revenue: { value: 100, currency: 'INR', basis } })),
});
const asksForRevenue = (r: TollRoad) => getDataGaps(r).some(g => g.id === 'annual-revenue');

test('press reports and claims never add up to a total', () => {
    assert.equal(estimateCumulativeRevenue(road([last], 'reported')), null);
    assert.equal(estimateCumulativeRevenue(road([last], 'claim')), null);
    assert.equal(estimateCumulativeRevenue(road([last], 'company_filing'))?.total, 100);
});

test('a few known years do not close the question of what was collected', () => {
    assert.ok(asksForRevenue(road([last], 'company_filing')));
    assert.ok(asksForRevenue(road([last - 2, last - 1, last], 'reported')));
    assert.ok(!asksForRevenue(road([last - 2, last - 1, last], 'company_filing')));
});
