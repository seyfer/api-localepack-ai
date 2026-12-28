import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CreateActivityLog migration for LocalePack.
 * Simplified activity types for order-based flow.
 */
export class CreateActivityLog1769369121235 implements MigrationInterface {
  name = 'CreateActivityLog1769369121235';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // action stored as varchar — enum enforced in application code only
    await queryRunner.query(
      `CREATE TABLE "activity_log" (
        "id" SERIAL NOT NULL,
        "action" character varying NOT NULL,
        "ipAddress" character varying,
        "userAgent" character varying,
        "metadata" jsonb,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "userId" integer,
        CONSTRAINT "PK_067d761e2956b77b14e534fd6f1" PRIMARY KEY ("id")
      )`,
    );

    await queryRunner.query(
      `CREATE INDEX "IDX_d19abacc8a508c0429478ad166" ON "activity_log" ("userId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_695624cb02a5da0e86cd4489c0" ON "activity_log" ("action")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_4df1cd3ed889a9d5cdd69e5347" ON "activity_log" ("createdAt")`,
    );

    await queryRunner.query(
      `ALTER TABLE "activity_log" ADD CONSTRAINT "FK_d19abacc8a508c0429478ad166b" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "activity_log" DROP CONSTRAINT "FK_d19abacc8a508c0429478ad166b"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_4df1cd3ed889a9d5cdd69e5347"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_695624cb02a5da0e86cd4489c0"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_d19abacc8a508c0429478ad166"`,
    );
    await queryRunner.query(`DROP TABLE "activity_log"`);
  }
}
