import test from 'node:test';
import assert from 'node:assert/strict';
import { unconfiguredAdminRepository } from './unconfigured-adapter';

test('unconfiguredAdminRepository returns honest empty lists and unconfigured metadata', async () => {
  const overview = await unconfiguredAdminRepository.getOverview();
  assert.equal(overview.grossRevenueUsdCents, null);
  assert.equal(overview.pendingCryptoDepositsCount, null);
  assert.equal(overview.pendingFulfillmentJobsCount, null);
  assert.equal(overview.meta.backendStatus, 'unconfigured');
  assert.equal(overview.pendingDeposits.length, 0);

  const products = await unconfiguredAdminRepository.listProducts({ status: 'all' });
  assert.equal(products.items.length, 0);
  assert.equal(products.totalCount, 0);
  assert.equal(products.meta.backendStatus, 'unconfigured');

  const deposits = await unconfiguredAdminRepository.listCryptoDeposits({ status: 'all' });
  assert.equal(deposits.items.length, 0);
  assert.equal(deposits.summary, null);
});

test('unconfiguredAdminRepository mutations return BACKEND_NOT_CONNECTED without mutating fake state', async () => {
  const outcomes = await Promise.all([
    unconfiguredAdminRepository.createProduct({
      title: 'Facebook Verified BM',
      slug: 'facebook-verified-bm',
      platformName: 'Facebook',
      categoryId: '11111111-1111-4111-8111-111111111111',
      priceUsd: '45.00',
      fulfillmentMode: 'credential_vault',
      warrantyHours: 24,
      stockQuantity: 5,
      lowStockThreshold: 10,
      status: 'draft',
      buyerSummary: 'Aged Facebook Business Manager asset delivered via secure vault.',
      internalFulfillmentNote: '',
    }),
    unconfiguredAdminRepository.updateProduct('11111111-1111-4111-8111-111111111111', {
      title: 'Updated Product',
      slug: 'updated-product',
      platformName: 'Facebook',
      categoryId: '11111111-1111-4111-8111-111111111111',
      priceUsd: '50.00',
      fulfillmentMode: 'credential_vault',
      warrantyHours: 24,
      stockQuantity: 5,
      lowStockThreshold: 10,
      status: 'active',
      buyerSummary: 'Updated description for storefront listing.',
      internalFulfillmentNote: '',
    }),
    unconfiguredAdminRepository.updateCategory('11111111-1111-4111-8111-111111111111', {
      name: 'Facebook Aged Accounts',
      slug: 'facebook-aged-accounts',
      platformName: 'Facebook',
      description: 'Updated description.',
      defaultCredentialTemplate: 'fb-2fa-5',
      icon: 'layers',
      sortOrder: 1,
      isVisible: true,
    }),
    unconfiguredAdminRepository.toggleInventorySyncSource(
      '11111111-1111-4111-8111-111111111111',
      false
    ),
    unconfiguredAdminRepository.updateSupportTicket('11111111-1111-4111-8111-111111111111', {
      status: 'resolved',
    }),
    unconfiguredAdminRepository.updateCouponStatus(
      '11111111-1111-4111-8111-111111111111',
      'disabled'
    ),
    unconfiguredAdminRepository.updateAnnouncementPublished(
      '11111111-1111-4111-8111-111111111111',
      false
    ),
  ]);

  for (const outcome of outcomes) {
    assert.equal(outcome.ok, false);
    if (!outcome.ok) {
      assert.equal(outcome.code, 'BACKEND_NOT_CONNECTED');
    }
  }
});
