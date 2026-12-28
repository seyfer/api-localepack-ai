import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddFormatTypeToOrders1772000000000 implements MigrationInterface {
  name = 'AddFormatTypeToOrders1772000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "formatType" character varying(50) NOT NULL DEFAULT 'chrome'`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "nestingDepth" integer NOT NULL DEFAULT 1`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "hasICU" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "hasPluralisation" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "outputStructure" character varying(100)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "orders" DROP COLUMN "outputStructure"`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" DROP COLUMN "hasPluralisation"`,
    );
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "hasICU"`);
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "nestingDepth"`);
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "formatType"`);
  }
}
