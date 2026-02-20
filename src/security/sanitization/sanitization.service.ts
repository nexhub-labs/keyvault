import { Injectable, Logger } from '@nestjs/common';
import sanitizeHtml from 'sanitize-html';
import { createHash } from 'crypto';

@Injectable()
export class SanitizationService {
    private readonly logger = new Logger(SanitizationService.name);

    // Configuration constants
    private readonly MAX_STRING_LENGTH = 1_000_000; // 1MB
    private readonly MAX_RECURSION_DEPTH = 50;
    private readonly MAX_ARRAY_LENGTH = 10_000;
    private readonly MAX_OBJECT_KEYS = 1_000;

    /**
     * Deeply sanitizes all string values in an object or array to prevent XSS.
     * Only sanitizes strings that contain HTML-like content.
     * Plain text is returned as-is and React handles safe rendering.
     */
    sanitizeInput(data: unknown, depth: number = 0): unknown {
        // Prevent stack overflow from deeply nested objects
        if (depth > this.MAX_RECURSION_DEPTH) {
            this.logger.warn(`Max recursion depth exceeded during sanitization`);
            throw new Error('Maximum recursion depth exceeded');
        }

        if (typeof data === 'string') {
            // Prevent DoS from extremely large strings
            if (data.length > this.MAX_STRING_LENGTH) {
                this.logger.warn(`String exceeds maximum length: ${data.length}`);
                throw new Error('String exceeds maximum allowed length');
            }

            // Only sanitize if the string contains HTML-like content
            // Plain text like "Research & Development" passes through unchanged
            if (this.containsHtml(data)) {
                const sanitized = sanitizeHtml(data, {
                    allowedTags: [],
                    allowedAttributes: {},
                    disallowedTagsMode: 'recursiveEscape',
                    parseStyleAttributes: false,
                });

                return sanitized;
            }

            // Return plain text as-is - React will handle safe rendering
            return data;
        }

        if (Array.isArray(data)) {
            // Prevent DoS from extremely large arrays
            if (data.length > this.MAX_ARRAY_LENGTH) {
                this.logger.warn(`Array exceeds maximum length: ${data.length}`);
                throw new Error('Array exceeds maximum allowed length');
            }

            return data.map((item) => this.sanitizeInput(item, depth + 1));
        }

        if (data && typeof data === 'object') {
            // Handle special objects that shouldn't be sanitized
            if (
                data instanceof Date ||
                data instanceof RegExp ||
                data instanceof Error ||
                Buffer.isBuffer(data)
            ) {
                return data;
            }

            // Prevent prototype pollution
            if (data.constructor && data.constructor !== Object) {
                this.logger.warn('Attempted to sanitize non-plain object');
            }

            // Handle Mongoose documents - convert to plain object first
            // This ensures we don't process Mongoose-specific internal keys
            const obj = typeof (data as { toObject?: () => Record<string, unknown> }).toObject === 'function' ? (data as { toObject: () => Record<string, unknown> }).toObject() : (data as Record<string, unknown>);

            const keys = Object.keys(obj);

            // Prevent DoS from objects with too many keys
            if (keys.length > this.MAX_OBJECT_KEYS) {
                this.logger.warn(`Object exceeds maximum keys: ${keys.length}`);
                throw new Error('Object exceeds maximum allowed keys');
            }

            const sanitized: Record<string, unknown> = {};

            for (const key of keys) {
                // Prevent prototype pollution attacks
                if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
                    this.logger.warn(`Blocked dangerous key: ${key}`);
                    continue;
                }

                if (Object.prototype.hasOwnProperty.call(obj, key)) {
                    sanitized[key] = this.sanitizeInput(obj[key], depth + 1);
                }
            }

            return sanitized;
        }

        return data;
    }

    /**
     * Detects if a string contains HTML-like content that needs sanitization.
     * Returns true if the string contains HTML tags or suspicious patterns.
     */
    private containsHtml(str: string): boolean {
        // Check for HTML tags (opening or closing)
        if (/<[a-z][\s\S]*>/i.test(str)) {
            return true;
        }

        // Check for HTML entities that might indicate encoded HTML
        if (/&[#a-z0-9]+;/i.test(str)) {
            // But exclude common legitimate uses of & in plain text
            // Only flag if it looks like an actual HTML entity
            const htmlEntityPattern = /&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/i;
            if (htmlEntityPattern.test(str)) {
                return true;
            }
        }

        // Check for javascript: or data: URI schemes
        if (/(javascript|data):/i.test(str)) {
            return true;
        }

        // Check for event handlers
        if (/on\w+\s*=/i.test(str)) {
            return true;
        }

        return false;
    }

    /**
     * Recursively removes sensitive fields from an object or array.
     * Enhanced with configurable blacklist and redaction logging.
     */
    sanitizeOutput(data: unknown, depth: number = 0): unknown {
        if (depth > this.MAX_RECURSION_DEPTH) {
            this.logger.warn(`Max recursion depth exceeded during output sanitization`);
            throw new Error('Maximum recursion depth exceeded');
        }

        // Comprehensive blacklist of sensitive fields
        const blacklist = new Set([
            // Authentication & Authorization
            'password',
            'passwordHash',
            'masterPasswordHash',
            'recoveryKeyHash',
            'twoFactorSecret',
            'twoFactorBackupCodes',
            'twoFactorBackupCodesHashes',
            'otpSecret',
            'apiKey',
            'secret',
            'accessToken',
            'access_token',
            'refreshToken',
            'refresh_token',
            'sessionToken',
            'bearerToken',
            'jwt',
            'jwtToken',

            // Payment & Billing
            'stripeCustomerId',
            'stripeSecretKey',
            'paystackCustomerId',
            'paystackSecretKey',
            'creditCard',
            'cvv',
            'cardNumber',

            // Sensitive User Data
            'ssn',
            'socialSecurityNumber',
            'taxId',
            'driverLicense',
            'passport',

            // OTP & Verification
            'code',
            'verificationCode',
            'resetToken',

            // Internal Fields
            '__v', // Mongoose version key - not needed by client

            // Private Keys
            'privateKey',
        ]);

        // Patterns for case-insensitive matching
        const blacklistPatterns = [
            /password/i,
            /secret/i,
            /token/i,
            /key$/i, // Matches "apiKey", "stripeKey", etc.
            /hash$/i, // Matches "passwordHash", etc.
            /code$/i, // Matches "verificationCode", "otpCode", etc.
        ];

        const shouldRedact = (key: string): boolean => {
            // Whitelist exceptions for fields needed by client
            const whitelist = new Set([
                // Encrypted fields needed for client-side decryption
                'wrappedMasterSeed',
                'encryptedPrivateKey',
                'masterPasswordSalt',
                'vaultSalt',
                'generatedKey',

                // Common identification fields
                '_id', // MongoDB document ID
                'id', // Alternative ID field
                'userId', // User references
                'organizationId', // Organization references
                'teamId', // Team references
                'productId', // Product references
                'orderId', // Order references

                // Metadata fields (safe to expose)
                'secretType', // Type/category of secret, not the secret itself

                // Add other *Id fields as needed
            ]);

            if (whitelist.has(key)) {
                return false;
            }

            // Check exact matches
            if (blacklist.has(key)) {
                return true;
            }

            // Exception: Don't redact fields ending in "Id" (like userId, productId)
            // These are typically safe reference identifiers
            if (key.endsWith('Id')) {
                return false;
            }

            // Check pattern matches
            return blacklistPatterns.some((pattern) => pattern.test(key));
        };

        if (typeof data === 'string') {
            return this.sanitizeInput(data, depth);
        }

        // NEW: Convert ObjectId to string
        if (data && typeof data === 'object' && (data as { constructor?: { name?: string } }).constructor?.name === 'ObjectId') {
            return (data as { toString: () => string }).toString();
        }

        if (Array.isArray(data)) {
            if (data.length > this.MAX_ARRAY_LENGTH) {
                this.logger.warn(`Array exceeds maximum length during output sanitization`);
                throw new Error('Array exceeds maximum allowed length');
            }
            return data.map((item) => this.sanitizeOutput(item, depth + 1));
        }

        const isPlainObject = Object.prototype.toString.call(data) === '[object Object]';

        if (isPlainObject || (data && typeof (data as { toObject?: () => Record<string, unknown> }).toObject === 'function')) {
            // Handle Mongoose documents
            const obj = typeof (data as { toObject?: () => Record<string, unknown> }).toObject === 'function' ? (data as { toObject: () => Record<string, unknown> }).toObject() : (data as Record<string, unknown>);

            const keys = Object.keys(obj);

            if (keys.length > this.MAX_OBJECT_KEYS) {
                this.logger.warn(`Object exceeds maximum keys during output sanitization`);
                throw new Error('Object exceeds maximum allowed keys');
            }

            const sanitized: Record<string, unknown> = {};

            for (const key of keys) {
                // Prevent prototype pollution
                if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
                    this.logger.warn(`Blocked dangerous key in output: ${key}`);
                    continue;
                }

                if (shouldRedact(key)) {
                    // Optionally log redacted fields for security monitoring
                    // this.logger.debug(`Redacted sensitive field: ${key}`);
                    continue;
                }

                if (Object.prototype.hasOwnProperty.call(obj, key)) {
                    sanitized[key] = this.sanitizeOutput(obj[key], depth + 1);
                }
            }

            return sanitized;
        }

        return data;
    }

    /**
     * Create a secure hash of sensitive data for logging/monitoring
     * without exposing the actual value
     */
    hashSensitiveValue(value: string): string {
        return createHash('sha256').update(value).digest('hex').substring(0, 16);
    }

    /**
     * Validate and sanitize email addresses
     */
    sanitizeEmail(email: string): string {
        if (typeof email !== 'string') {
            throw new Error('Email must be a string');
        }

        const sanitized = email.trim().toLowerCase();

        // Basic email validation
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(sanitized)) {
            throw new Error('Invalid email format');
        }

        // Additional sanitization to prevent HTML injection in email field
        return sanitizeHtml(sanitized, {
            allowedTags: [],
            allowedAttributes: {},
        });
    }

    /**
     * Sanitize URLs to prevent javascript:, data:, and other dangerous protocols
     */
    sanitizeUrl(url: string): string {
        if (typeof url !== 'string') {
            throw new Error('URL must be a string');
        }

        const sanitized = url.trim();

        // Whitelist safe protocols
        const safeProtocols = ['http:', 'https:', 'mailto:'];

        try {
            const parsed = new URL(sanitized);
            if (!safeProtocols.includes(parsed.protocol)) {
                throw new Error(`Unsafe URL protocol: ${parsed.protocol}`);
            }
            return parsed.toString();
        } catch (error) {
            throw new Error('Invalid URL format');
        }
    }
}