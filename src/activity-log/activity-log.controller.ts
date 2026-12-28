import {
  Controller,
  Get,
  UseGuards,
  Query,
  HttpStatus,
  HttpCode,
  Request,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { ActivityLogService } from './activity-log.service';
import { ActivityLog } from './domain/activity-log';
import { QueryActivityLogDto } from './dto/query-activity-log.dto';
import {
  InfinityPaginationResponse,
  InfinityPaginationResponseDto,
} from '../utils/dto/infinity-pagination-response.dto';
import { infinityPagination } from '../utils/infinity-pagination';

@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@ApiTags('Users')
@Controller({
  path: 'users',
  version: '1',
})
export class ActivityLogController {
  constructor(private readonly activityLogService: ActivityLogService) {}

  @ApiOkResponse({
    type: InfinityPaginationResponse(ActivityLog),
  })
  @Get('activity')
  @HttpCode(HttpStatus.OK)
  async getMyActivity(
    @Request() request,
    @Query() query: QueryActivityLogDto,
  ): Promise<InfinityPaginationResponseDto<ActivityLog>> {
    const page = query?.page ?? 1;
    let limit = query?.limit ?? 10;
    if (limit > 50) {
      limit = 50;
    }

    const userId = request.user.id;

    let activities: ActivityLog[];
    if (query.action) {
      activities = await this.activityLogService.findByUserIdAndAction({
        userId,
        action: query.action,
        paginationOptions: { page, limit },
      });
    } else {
      activities = await this.activityLogService.findByUserId({
        userId,
        paginationOptions: { page, limit },
      });
    }

    return infinityPagination(activities, { page, limit });
  }
}
