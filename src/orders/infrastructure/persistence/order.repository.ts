import { OrderEntity } from './relational/entities/order.entity';
import { OrderKeysEntity } from './relational/entities/order-keys.entity';

export const ORDER_REPOSITORY = Symbol('ORDER_REPOSITORY');

export interface OrderRepository {
  create(data: Partial<OrderEntity>): Promise<OrderEntity>;
  findByUuid(uuid: string): Promise<OrderEntity | null>;
  findById(id: number): Promise<OrderEntity | null>;
  update(id: number, data: Partial<OrderEntity>): Promise<OrderEntity>;
  createOrderKeys(data: Partial<OrderKeysEntity>): Promise<OrderKeysEntity>;
  findOrderKeysByOrderId(orderId: number): Promise<OrderKeysEntity | null>;
  deleteOrderKeys(id: number): Promise<void>;
  findByStripePaymentIntentId(
    paymentIntentId: string,
  ): Promise<OrderEntity | null>;
  findAbandonedOrders(cutoffTime: Date): Promise<OrderEntity[]>;
}
