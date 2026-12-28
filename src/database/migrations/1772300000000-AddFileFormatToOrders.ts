import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddFileFormatToOrders1772300000000 implements MigrationInterface {
  name = 'AddFileFormatToOrders1772300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "fileFormat" varchar(10) NOT NULL DEFAULT 'json'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "fileFormat"`);
  }
}
