import { Injectable, Logger } from '@nestjs/common';

export interface ExchangeRates {
    [key: string]: number;
}

@Injectable()
export class ExchangeRateService {
    private readonly logger = new Logger(ExchangeRateService.name);
    private rates: ExchangeRates | null = null;
    private lastFetched: number = 0;
    private readonly CACHE_MS = 24 * 60 * 60 * 1000; // 24 hours

    async getLatestRates(): Promise<ExchangeRates> {
        const now = Date.now();
        if (this.rates && (now - this.lastFetched < this.CACHE_MS)) {
            return this.rates;
        }

        try {
            // this.logger.log('Fetching latest exchange rates from public API...');
            // Using a public API that doesn't require keys for simple rates
            const res = await fetch('https://open.er-api.com/v6/latest/USD');
            if (!res.ok) throw new Error('Exchange rate API returned error');

            const data = await res.json();
            if (data.result === 'success' && data.rates) {
                this.rates = data.rates;
                this.lastFetched = now;
                // this.logger.log('Exchange rates updated successfully');
                return this.rates!;
            }
            throw new Error('Invalid response format from exchange rate API');
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            this.logger.error(`Failed to fetch exchange rates: ${message}`);
            // Fallback to minimal static rates or previous cache if API fails
            return this.rates || { USD: 1, NGN: 1515 }; // Hard fallback value as example
        }
    }
}
