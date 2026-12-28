import {
  HttpStatus,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CreateUserDto } from './dto/create-user.dto';
import { NullableType } from '../utils/types/nullable.type';
import { FilterUserDto, SortUserDto } from './dto/query-user.dto';
import { UserRepository } from './infrastructure/persistence/user.repository';
import { User } from './domain/user';
import { IPaginationOptions } from '../utils/types/pagination-options';
import { UpdateUserDto } from './dto/update-user.dto';
import { UpdateSubscriptionDto } from './dto/update-subscription.dto';

/**
 * Simplified UsersService for LocalePack.
 * Handles minimal user management for anonymous checkout flow.
 */
@Injectable()
export class UsersService {
  constructor(private readonly usersRepository: UserRepository) {}

  async create(createUserDto: CreateUserDto): Promise<User> {
    // Check if email already exists
    const existingUser = await this.usersRepository.findByEmail(
      createUserDto.email,
    );
    if (existingUser) {
      throw new UnprocessableEntityException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errors: {
          email: 'emailAlreadyExists',
        },
      });
    }

    return this.usersRepository.create({
      email: createUserDto.email,
      stripeCustomerId: createUserDto.stripeCustomerId,
    });
  }

  findManyWithPagination({
    filterOptions,
    sortOptions,
    paginationOptions,
  }: {
    filterOptions?: FilterUserDto | null;
    sortOptions?: SortUserDto[] | null;
    paginationOptions: IPaginationOptions;
  }): Promise<User[]> {
    return this.usersRepository.findManyWithPagination({
      filterOptions,
      sortOptions,
      paginationOptions,
    });
  }

  findById(id: User['id']): Promise<NullableType<User>> {
    return this.usersRepository.findById(id);
  }

  findByIds(ids: User['id'][]): Promise<User[]> {
    return this.usersRepository.findByIds(ids);
  }

  findByEmail(email: User['email']): Promise<NullableType<User>> {
    return this.usersRepository.findByEmail(email);
  }

  async update(
    id: User['id'],
    updateUserDto: UpdateUserDto,
  ): Promise<User | null> {
    // Check email uniqueness if updating email
    if (updateUserDto.email) {
      const userObject = await this.usersRepository.findByEmail(
        updateUserDto.email,
      );

      if (userObject && userObject.id !== id) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: {
            email: 'emailAlreadyExists',
          },
        });
      }
    }

    return this.usersRepository.update(id, {
      email: updateUserDto.email,
      stripeCustomerId: updateUserDto.stripeCustomerId,
    });
  }

  async remove(id: User['id']): Promise<void> {
    await this.usersRepository.remove(id);
  }

  async updateSubscription(
    id: User['id'],
    subscriptionDto: UpdateSubscriptionDto,
  ): Promise<User | null> {
    return this.usersRepository.update(id, {
      stripeCustomerId: subscriptionDto.stripeCustomerId,
    });
  }

  async findByStripeCustomerId(
    stripeCustomerId: string,
  ): Promise<NullableType<User>> {
    return this.usersRepository.findByStripeCustomerId(stripeCustomerId);
  }

  /**
   * Create a minimal user from email or find existing user.
   * Used for anonymous checkout flow - creates user with just email.
   */
  async createOrFindByEmail(email: string): Promise<User> {
    // Try to find existing user
    const existingUser = await this.usersRepository.findByEmail(email);
    if (existingUser) {
      return existingUser;
    }

    // Create minimal user with just email
    return this.usersRepository.create({
      email,
    });
  }
}
