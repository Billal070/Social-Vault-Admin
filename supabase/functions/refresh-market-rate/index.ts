import { withSupabase } from 'npm:@supabase/server@1';

import { parseBinanceUsdtUsdPrice } from './binance.ts';
import { handleRateRefresh } from './handler.ts';

const BINANCE_USDT_USD_URL =
  'https://data-api.binance.vision/api/v3/ticker/price?symbol=USDTUSD';

const handler = {
  fetch: withSupabase({ auth: 'none' }, async (req, ctx) => {
    return handleRateRefresh(req, {
      getHmacConfig: async () => {
        const { data, error } = await ctx.supabaseAdmin.rpc(
          'get_rate_refresh_hmac_config',
        );
        if (error) throw new Error('hmac_config_unavailable');
        return data;
      },

      consumeNonce: async (nonce, expiresAt) => {
        const { data, error } = await ctx.supabaseAdmin.rpc(
          'consume_rate_refresh_nonce',
          { p_nonce: nonce, p_expires_at: expiresAt },
        );
        if (error) throw new Error('nonce_store_unavailable');
        return data === true;
      },

      fetchBinanceRate: async () => {
        const response = await fetch(BINANCE_USDT_USD_URL, {
          signal: AbortSignal.timeout(5000),
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) throw new Error('binance_http_error');
        return parseBinanceUsdtUsdPrice(await response.json());
      },

      recordRate: async (rate, fetchedAt) => {
        const { data, error } = await ctx.supabaseAdmin.rpc(
          'record_binance_rate',
          { p_rate: rate, p_fetched_at: fetchedAt },
        );
        if (error) throw new Error('rate_record_failed');
        return data === true;
      },
    });
  }),
};

export default handler;
