import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { OrderEntity } from '../entities/order.entity';
import { OrderKeysEntity } from '../entities/order-keys.entity';
import { OrderRepository as OrderRepositoryInterface } from '../../order.repository';
import { OrderStatus } from '../../../../domain/order-status.enum';

@Injectable()
export class OrderRepository implements OrderRepositoryInterface {
  constructor(
    @InjectRepository(OrderEntity)
    private readonly orderRepository: Repository<OrderEntity>,
    @InjectRepository(OrderKeysEntity)
    private readonly orderKeysRepository: Repository<OrderKeysEntity>,
  ) {}

  async create(data: Partial<OrderEntity>): Promise<OrderEntity> {
    const order = this.orderRepository.create(data);
    return this.orderRepository.save(order);
  }

  async findByUuid(uuid: string): Promise<OrderEntity | null> {
    return this.orderRepository.findOne({ where: { uuid } });
  }

  async findById(id: number): Promise<OrderEntity | null> {
    return this.orderRepository.findOne({ where: { id } });
  }

  async update(id: number, data: Partial<OrderEntity>): Promise<OrderEntity> {
    await this.orderRepository.update(id, data);
    const updated = await this.findById(id);
    if (!updated) {
      throw new Error(`Order with id ${id} not found`);
    }
    return updated;
  }

  async createOrderKeys(
    data: Partial<OrderKeysEntity>,
  ): Promise<OrderKeysEntity> {
    const orderKeys = this.orderKeysRepository.create(data);
    return this.orderKeysRepository.save(orderKeys);
  }

  async findOrderKeysByOrderId(
    orderId: number,
  ): Promise<OrderKeysEntity | null> {
    return this.orderKeysRepository.findOne({ where: { orderId } });
  }

  async deleteOrderKeys(id: number): Promise<void> {
    await this.orderKeysRepository.delete(id);
  }

  async findByStripePaymentIntentId(
    paymentIntentId: string,
  ): Promise<OrderEntity | null> {
    return this.orderRepository.findOne({
      where: { stripePaymentIntentId: paymentIntentId },
    });
  }

  /**
   * Find orders that are abandoned (CREATED status, have email, created before cutoff, no reminder sent)
   */
  async findAbandonedOrders(cutoffTime: Date): Promise<OrderEntity[]> {
    return this.orderRepository.find({
      where: {
        status: OrderStatus.CREATED,
        abandonedCartReminderSent: false,
        createdAt: LessThan(cutoffTime),
      },
    });
  }
}
