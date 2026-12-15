import { withSupabase } from 'npm:@supabase/server@1';

import { parseBinanceUsdtUsdPrice } from './binance.ts';
import { parseBinanceTicker, toUsdRate, type CoinRateResult } from './coin-rates.ts';
import { handleRateRefresh } from './handler.ts';

const BINANCE_USDT_USD_URL =
  'https://data-api.binance.vision/api/v3/ticker/price?symbol=USDTUSD';
const BINANCE_TICKER_URL = 'https://data-api.binance.vision/api/v3/ticker/price';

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

      refreshCoinRates: async (usdtUsdRate) => {
        const { data: methods, error } = await ctx.supabaseAdmin
          .from('deposit_payment_methods')
          .select('id, binance_symbol')
          .eq('method_type', 'crypto')
          .eq('rate_source', 'live')
          .not('binance_symbol', 'is', null);

        if (error) throw new Error('coin_methods_unavailable');

        const results: CoinRateResult[] = [];
        for (const method of methods ?? []) {
          const symbol = String(method.binance_symbol ?? '').trim().toUpperCase();
          try {
            if (!symbol) throw new Error('missing_pair');
            const response = await fetch(
              `${BINANCE_TICKER_URL}?symbol=${encodeURIComponent(symbol)}`,
              {
                signal: AbortSignal.timeout(5000),
                headers: { Accept: 'application/json' },
              },
            );
            if (!response.ok) throw new Error('binance_http_error');

            const price = parseBinanceTicker(await response.json(), symbol);
            const rateUsd = toUsdRate(symbol, price, usdtUsdRate);

            const { error: recordError } = await ctx.supabaseAdmin.rpc(
              'record_coin_live_rate',
              {
                p_method_id: method.id,
                p_rate: rateUsd,
                p_fetched_at: new Date().toISOString(),
              },
            );
            if (recordError) throw new Error('rate_record_failed');

            results.push({ id: method.id, symbol, ok: true, rateUsd });
          } catch (error) {
            const message = error instanceof Error ? error.message : 'coin_rate_failed';
            await ctx.supabaseAdmin.rpc('record_coin_live_rate', {
              p_method_id: method.id,
              p_rate: null,
              p_fetched_at: null,
              p_error: message,
            });
            results.push({ id: method.id, symbol, ok: false, error: message });
          }
        }

        return {
          updated: results.filter((item) => item.ok).length,
          failed: results.filter((item) => !item.ok).length,
          results,
        };
      },
    });
  }),
};

export default handler;
