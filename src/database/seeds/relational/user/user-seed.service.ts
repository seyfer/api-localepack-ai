import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserEntity } from '../../../../users/infrastructure/persistence/relational/entities/user.entity';

/**
 * Simplified UserSeedService for LocalePack.
 * Creates minimal test users with just email.
 */
@Injectable()
export class UserSeedService {
  constructor(
    @InjectRepository(UserEntity)
    private repository: Repository<UserEntity>,
  ) {}

  async run() {
    // Seed an admin user for testing
    const adminEmail = 'admin@example.com';
    const countAdmin = await this.repository.count({
      where: { email: adminEmail },
    });

    if (!countAdmin) {
      await this.repository.save(
        this.repository.create({
          email: adminEmail,
        }),
      );
    }

    // Seed a regular user for testing
    const userEmail = 'john.doe@example.com';
    const countUser = await this.repository.count({
      where: { email: userEmail },
    });

    if (!countUser) {
      await this.repository.save(
        this.repository.create({
          email: userEmail,
        }),
      );
    }
  }
}
