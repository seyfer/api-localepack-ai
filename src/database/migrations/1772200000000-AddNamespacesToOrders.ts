import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddNamespacesToOrders1772200000000 implements MigrationInterface {
  name = 'AddNamespacesToOrders1772200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "orders" ADD "namespaces" jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "namespaces"`);
  }
}
