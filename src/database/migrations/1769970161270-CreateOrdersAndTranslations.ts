import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateOrdersAndTranslations1769970161270
  implements MigrationInterface
{
  name = 'CreateOrdersAndTranslations1769970161270';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "translation_cache" ("id" SERIAL NOT NULL, "sourceHash" character varying(64) NOT NULL, "sourceText" text NOT NULL, "translations" jsonb NOT NULL DEFAULT '{}', "modelVersion" character varying(50) NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_017623a886212605c6282d1ddb5" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ce34e5b6a0a6b01734882abdf0" ON "translation_cache" ("sourceHash") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_5d5566217f8192f599e104ed60" ON "translation_cache" ("sourceHash", "modelVersion") `,
    );
    // status stored as varchar — enum enforced in application code only
    await queryRunner.query(
      `CREATE TABLE "orders" ("id" SERIAL NOT NULL, "uuid" uuid NOT NULL, "status" character varying NOT NULL DEFAULT 'CREATED', "userId" integer, "email" character varying NOT NULL, "sourceLanguage" character varying NOT NULL DEFAULT 'en', "targetLanguages" text[], "extensionName" character varying, "translateExtensionName" boolean NOT NULL DEFAULT true, "tokenCount" integer, "pricePerLanguage" numeric(10,4), "totalPrice" numeric(10,2), "hasPriority" boolean NOT NULL DEFAULT false, "stripeSessionId" character varying, "stripePaymentIntentId" character varying, "paidAt" TIMESTAMP WITH TIME ZONE, "isZipReady" boolean NOT NULL DEFAULT false, "completedAt" TIMESTAMP WITH TIME ZONE, "errorMessage" character varying, "abandonedCartReminderSent" boolean NOT NULL DEFAULT false, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, CONSTRAINT "UQ_04a64e7c04376e27182f8c0fa17" UNIQUE ("uuid"), CONSTRAINT "PK_710e2d4957aa5878dfe94e4ac2f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_04a64e7c04376e27182f8c0fa1" ON "orders" ("uuid") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_775c9f06fc27ae3ff8fb26f2c4" ON "orders" ("status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_290bc8842ff16ea3be0f1a74c3" ON "orders" ("email") `,
    );
    await queryRunner.query(
      `CREATE TABLE "order_translations" ("id" SERIAL NOT NULL, "orderId" integer NOT NULL, "orderUUID" uuid NOT NULL, "language" character varying(10) NOT NULL, "messageKey" character varying NOT NULL, "isTranslated" boolean NOT NULL DEFAULT false, "translationCacheId" integer, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_08f8ad36b5d3a287302d1773e46" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_6171ff9650ae86dcff19974943" ON "order_translations" ("orderUUID") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_927e1f9234a009015cc663d527" ON "order_translations" ("language") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_c959e50de702e55b34cd105206" ON "order_translations" ("orderId", "language", "messageKey") `,
    );
    await queryRunner.query(
      `CREATE TABLE "order_keys" ("id" SERIAL NOT NULL, "orderId" integer NOT NULL, "orderUUID" uuid NOT NULL, "keys" text[] NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_bb819a5e724a19054448e0933b1" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_049b4c457773084c239b093396" ON "order_keys" ("orderUUID") `,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD CONSTRAINT "FK_151b79a83ba240b0cb31b2302d1" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_translations" ADD CONSTRAINT "FK_20f533b48fad29d95872949e762" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_translations" ADD CONSTRAINT "FK_8349e7b0ffcd70be79738ba9109" FOREIGN KEY ("translationCacheId") REFERENCES "translation_cache"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_keys" ADD CONSTRAINT "FK_7566872b7f57a386074c06d6420" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "order_keys" DROP CONSTRAINT "FK_7566872b7f57a386074c06d6420"`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_translations" DROP CONSTRAINT "FK_8349e7b0ffcd70be79738ba9109"`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_translations" DROP CONSTRAINT "FK_20f533b48fad29d95872949e762"`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" DROP CONSTRAINT "FK_151b79a83ba240b0cb31b2302d1"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_049b4c457773084c239b093396"`,
    );
    await queryRunner.query(`DROP TABLE "order_keys"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_c959e50de702e55b34cd105206"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_927e1f9234a009015cc663d527"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_6171ff9650ae86dcff19974943"`,
    );
    await queryRunner.query(`DROP TABLE "order_translations"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_290bc8842ff16ea3be0f1a74c3"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_775c9f06fc27ae3ff8fb26f2c4"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_04a64e7c04376e27182f8c0fa1"`,
    );
    await queryRunner.query(`DROP TABLE "orders"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_5d5566217f8192f599e104ed60"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_ce34e5b6a0a6b01734882abdf0"`,
    );
    await queryRunner.query(`DROP TABLE "translation_cache"`);
  }
}
