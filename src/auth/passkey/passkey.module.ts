import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PasskeyService } from './passkey.service';
import { PasskeyController } from './passkey.controller';
import { UserKeys, UserKeysSchema } from '../../schemas/user-keys.schema';

@Module({
    imports: [
        MongooseModule.forFeature([{ name: UserKeys.name, schema: UserKeysSchema }]),
    ],
    controllers: [PasskeyController],
    providers: [PasskeyService],
    exports: [PasskeyService],
})
export class PasskeyModule { }
