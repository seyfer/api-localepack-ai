import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrderEntity } from './entities/order.entity';
import { OrderKeysEntity } from './entities/order-keys.entity';
import { OrderRepository } from './repositories/order.repository';
import { ORDER_REPOSITORY } from '../order.repository';

@Module({
  imports: [TypeOrmModule.forFeature([OrderEntity, OrderKeysEntity])],
  providers: [
    {
      provide: ORDER_REPOSITORY,
      useClass: OrderRepository,
    },
  ],
  exports: [ORDER_REPOSITORY],
})
export class RelationalOrderPersistenceModule {}
