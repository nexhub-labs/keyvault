import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { validate } from './env.validation';

@Injectable()
export class ConfigWatcherService implements OnModuleInit {
    private readonly logger = new Logger(ConfigWatcherService.name);
    private readonly envFiles = ['.env.local', '.env'];

    onModuleInit() {
        this.envFiles.forEach(file => {
            const filePath = path.resolve(process.cwd(), file);
            if (fs.existsSync(filePath)) {
                this.logger.log(`Watching for environment changes in: ${file}`);
                // Watch for changes
                fs.watch(filePath, (event) => {
                    if (event === 'change') {
                        // this.logger.log(`Detected change in ${file}. Validating...`);
                        this.validateAndReload();
                    }
                });
            }
        });
    }

    private validateAndReload() {
        try {
            // 1. Read and parse environment files manually to validate
            // We simulate a merged environment object
            const mergedConfig: Record<string, string> = { ...process.env as Record<string, string> };

            this.envFiles.reverse().forEach(file => {
                const filePath = path.resolve(process.cwd(), file);
                if (fs.existsSync(filePath)) {
                    const content = fs.readFileSync(filePath, 'utf8');
                    const parsed = this.parseDotenv(content);
                    Object.assign(mergedConfig, parsed);
                }
            });

            // 2. Run the strict validation
            validate(mergedConfig);

            // this.logger.log('✅ Secure Recovery: Valid configuration detected. Restarting server to apply changes...');

            // Allow logs to flush
            setTimeout(() => {
                // In production, a process manager (PM2/Docker) or 'nest start --watch' will catch this and restart.
                process.exit(0);
            }, 1000);
        } catch (error) {
            this.logger.error('⚠️ Secure Recovery: INVALID configuration detected.');
            // this.logger.error(`Error details: ${error.message}`);
            this.logger.warn('Recovery mode active: Server will continue running with the last known stable configuration.');
        }
    }

    /**
     * Minimal dotenv parser to avoid extra dependencies
     */
    private parseDotenv(src: string): Record<string, string> {
        const obj: Record<string, string> = {};
        src.split('\n').forEach(line => {
            const keyValueArr = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
            if (keyValueArr != null) {
                const key = keyValueArr[1];
                let value = keyValueArr[2] ?? '';
                const len = value ? value.length : 0;
                if (len > 0 && value.charAt(0) === '"' && value.charAt(len - 1) === '"') {
                    value = value.replace(/\\n/gm, '\n');
                }
                obj[key] = value.replace(/(^['"]|['"]$)/g, '').trim();
            }
        });
        return obj;
    }
}
