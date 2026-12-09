import test from 'node:test';
import assert from 'node:assert/strict';
import { unconfiguredAdminRepository } from './unconfigured-adapter';

test('unconfiguredAdminRepository returns honest empty lists and unconfigured metadata', async () => {
  const overview = await unconfiguredAdminRepository.getOverview();
  assert.equal(overview.grossRevenueUsdCents, null);
  assert.equal(overview.pendingCryptoDepositsCount, null);
  assert.equal(overview.meta.backendStatus, 'unconfigured');
  assert.equal(overview.pendingDeposits.length, 0);

  const products = await unconfiguredAdminRepository.listProducts({ status: 'all' });
  assert.equal(products.items.length, 0);
  assert.equal(products.totalCount, 0);
  assert.equal(products.meta.backendStatus, 'unconfigured');

  const deposits = await unconfiguredAdminRepository.listCryptoDeposits({ status: 'all' });
  assert.equal(deposits.items.length, 0);
});

test('unconfiguredAdminRepository mutations return BACKEND_NOT_CONNECTED without mutating fake state', async () => {
  const outcome = await unconfiguredAdminRepository.createProduct({
    title: 'Facebook Verified BM',
    slug: 'facebook-verified-bm',
    platformName: 'Facebook',
    categoryName: 'Facebook Business Managers',
    priceUsd: '45.00',
    fulfillmentMode: 'credential_vault',
    warrantyHours: 24,
    status: 'draft',
    buyerSummary: 'Aged Facebook Business Manager asset delivered via secure vault.',
    internalFulfillmentNote: '',
  });

  assert.equal(outcome.ok, false);
  if (!outcome.ok) {
    assert.equal(outcome.code, 'BACKEND_NOT_CONNECTED');
  }
});
