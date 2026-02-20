import { Injectable, BadRequestException, Inject } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import {
    generateRegistrationOptions,
    verifyRegistrationResponse,
    generateAuthenticationOptions,
    verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { ConfigService } from '@nestjs/config';
import { Model } from 'mongoose';
import { InjectModel } from '@nestjs/mongoose';
import { UserKeys, UserKeysDocument } from '../../schemas/user-keys.schema';

/** Authenticator transport types for WebAuthn */
type AuthenticatorTransport = 'usb' | 'ble' | 'nfc' | 'internal' | 'cable' | 'hybrid' | 'smart-card';

/** Registration response body from frontend */
export interface PasskeyRegistrationBody {
    id: string;
    rawId: string;
    type: 'public-key';
    response: {
        clientDataJSON: string;
        attestationObject: string;
        transports?: AuthenticatorTransport[];
    };
    clientExtensionResults: Record<string, unknown>;
    hardwareWrappedMasterSeed?: string;
    hardwareWrappedMasterSeedIv?: string;
}

/** Authentication response body from frontend */
export interface PasskeyAuthenticationBody {
    id: string;
    rawId: string;
    type: 'public-key';
    response: {
        clientDataJSON: string;
        authenticatorData: string;
        signature: string;
        userHandle?: string;
    };
    clientExtensionResults: Record<string, unknown>;
}

/** Mongoose update operation shape for passkey registration */
interface PasskeyUpdatePayload {
    $push: {
        passkeys: {
            credentialID: string;
            publicKey: string;
            counter: number;
            transports?: AuthenticatorTransport[];
        };
    };
    $set?: {
        hardwareWrappedMasterSeed: string;
        hardwareWrappedMasterSeedIv: string;
    };
}

@Injectable()
export class PasskeyService {
    private readonly rpName = 'KeyVault';
    private readonly rpID: string;
    private readonly origin: string;

    constructor(
        @Inject(CACHE_MANAGER) private cacheManager: Cache,
        private configService: ConfigService,
        @InjectModel(UserKeys.name) private userKeysModel: Model<UserKeysDocument>,
    ) {
        this.rpID = this.configService.get<string>('WEBAUTHN_RP_ID', 'localhost');
        this.origin = this.configService.get<string>('WEBAUTHN_ORIGIN', 'http://localhost:6252');
    }

    async getRegistrationOptions(user: { id: string, email: string }) {
        const userKeys = await this.userKeysModel.findOne({ userId: user.id });
        const options = await generateRegistrationOptions({
            rpName: this.rpName,
            rpID: this.rpID,
            userID: new TextEncoder().encode(user.id),
            userName: user.email,
            attestationType: 'none',
            authenticatorSelection: {
                residentKey: 'required',
                userVerification: 'preferred',
            },
            excludeCredentials: userKeys?.passkeys?.map(p => ({
                id: p.credentialID,
                type: 'public-key',
            })) || [],
            supportedAlgorithmIDs: [-7, -257], // ES256, RS256
        });

        // Store challenge for verification (expires in 2 minutes)
        await this.cacheManager.set(`registration_challenge_${user.id}`, options.challenge, 120000);

        return options;
    }

    async verifyRegistration(userId: string, body: PasskeyRegistrationBody) {
        const expectedChallenge = await this.cacheManager.get<string>(`registration_challenge_${userId}`);
        if (!expectedChallenge) {
            throw new BadRequestException('Challenge expired or not found');
        }

        const verification = await verifyRegistrationResponse({
            response: body,
            expectedChallenge,
            expectedOrigin: this.origin,
            expectedRPID: this.rpID,
        });

        if (verification.verified && verification.registrationInfo) {
            const { credential } = verification.registrationInfo;
            const { id: credentialID, publicKey: credentialPublicKey, counter } = credential;

            // Save to DB
            const updateData: PasskeyUpdatePayload = {
                $push: {
                    passkeys: {
                        credentialID: Buffer.from(credentialID).toString('base64'),
                        publicKey: Buffer.from(credentialPublicKey).toString('base64'),
                        counter,
                        transports: body.response.transports,
                    }
                }
            };

            // If hardware wrapped seed is provided, update it
            if (body.hardwareWrappedMasterSeed && body.hardwareWrappedMasterSeedIv) {
                updateData.$set = {
                    hardwareWrappedMasterSeed: body.hardwareWrappedMasterSeed,
                    hardwareWrappedMasterSeedIv: body.hardwareWrappedMasterSeedIv,
                };
            }

            await this.userKeysModel.updateOne({ userId }, updateData);

            return { verified: true };
        }

        throw new BadRequestException('Verification failed');
    }

    async getAuthenticationOptions(userId: string) {
        const userKeys = await this.userKeysModel.findOne({ userId });
        if (!userKeys || !userKeys.passkeys.length) {
            throw new BadRequestException('No passkeys registered for this user');
        }

        const options = await generateAuthenticationOptions({
            rpID: this.rpID,
            allowCredentials: userKeys.passkeys.map(p => ({
                id: p.credentialID,
                type: 'public-key',
                transports: p.transports as AuthenticatorTransport[] | undefined,
            })),
            userVerification: 'preferred',
        });

        await this.cacheManager.set(`authentication_challenge_${userId}`, options.challenge, 120000);

        return options;
    }

    async verifyAuthentication(userId: string, body: PasskeyAuthenticationBody) {
        const expectedChallenge = await this.cacheManager.get<string>(`authentication_challenge_${userId}`);
        if (!expectedChallenge) {
            throw new BadRequestException('Challenge expired or not found');
        }

        const userKeys = await this.userKeysModel.findOne({ userId });
        const passkey = userKeys?.passkeys.find(p => p.credentialID === body.id);

        if (!passkey) {
            throw new BadRequestException('Credential not found');
        }

        const verification = await verifyAuthenticationResponse({
            response: body,
            expectedChallenge,
            expectedOrigin: this.origin,
            expectedRPID: this.rpID,
            credential: {
                id: passkey.credentialID,
                publicKey: Buffer.from(passkey.publicKey, 'base64'),
                counter: passkey.counter,
                transports: passkey.transports as AuthenticatorTransport[] | undefined,
            },
        });

        if (verification.verified) {
            // Update counter
            await this.userKeysModel.updateOne(
                { userId, 'passkeys.credentialID': body.id },
                { $set: { 'passkeys.$.counter': verification.authenticationInfo.newCounter } }
            );

            if (!userKeys) {
                throw new BadRequestException('User keys not found');
            }

            return {
                verified: true,
                hardwareWrappedMasterSeed: userKeys.hardwareWrappedMasterSeed,
                hardwareWrappedMasterSeedIv: userKeys.hardwareWrappedMasterSeedIv,
                vaultSalt: userKeys.vaultSalt,
            };
        }

        throw new BadRequestException('Authentication failed');
    }
}
