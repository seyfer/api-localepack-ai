import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDownloadedAtToOrders1770560454166
  implements MigrationInterface
{
  name = 'AddDownloadedAtToOrders1770560454166';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_e12875dfb3b1d92d7d7c5377e22"`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "downloadedAt" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e12875dfb3b1d92d7d7c5377e2" ON "user" ("email") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_e12875dfb3b1d92d7d7c5377e2"`,
    );
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "downloadedAt"`);
    await queryRunner.query(
      `CREATE INDEX "IDX_e12875dfb3b1d92d7d7c5377e22" ON "user" ("email") `,
    );
  }
}
