import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQrPayload, validateDepositAddress } from './deposit-address';

const TRC20 = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE';
const BEP20 = '0x1111111111111111111111111111111111111111';

test('valid TRC20 and BEP20 address formats pass', () => {
  assert.equal(validateDepositAddress('TRC20', TRC20), null);
  assert.equal(validateDepositAddress('BEP20', BEP20), null);
});

test('wrong network, malformed or empty addresses are rejected', () => {
  assert.match(validateDepositAddress('TRC20', BEP20) ?? '', /TRC20/);
  assert.match(validateDepositAddress('BEP20', TRC20) ?? '', /BEP20/);
  assert.match(validateDepositAddress('TRC20', '') ?? '', /wallet address/);
  assert.match(validateDepositAddress('BEP20', '0x1234') ?? '', /BEP20/);
});

test('QR payload prefers an explicit payload and falls back to the address', () => {
  assert.equal(buildQrPayload({ walletAddress: TRC20 }), TRC20);
  assert.equal(
    buildQrPayload({ walletAddress: TRC20, qrPayload: `tron:${TRC20}` }),
    `tron:${TRC20}`
  );
  assert.equal(buildQrPayload({ walletAddress: '  ' }), null);
});
