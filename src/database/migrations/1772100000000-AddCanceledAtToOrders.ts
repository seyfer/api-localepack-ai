import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCanceledAtToOrders1772100000000 implements MigrationInterface {
  name = 'AddCanceledAtToOrders1772100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "orders" ADD "canceledAt" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "canceledAt"`);
  }
}
