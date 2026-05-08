import { Module, Global } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { UserKeys, UserKeysSchema } from "../schemas/user-keys.schema";
import { SupabaseService } from "./supabase.service";

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: UserKeys.name, schema: UserKeysSchema },
    ]),
  ],
  providers: [SupabaseService],
  exports: [SupabaseService],
})
export class SupabaseModule {}
