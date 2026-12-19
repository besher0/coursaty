import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '@/modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from '@/modules/auth/guards/roles.guard';
import { Roles } from '@/modules/auth/roles.decorator';
import { BundlesService } from '../services/bundles.service';
import {
  AdminBundlesQueryDto,
  BundleCourseOptionsQueryDto,
  CreateBundleDto,
  UpdateBundleDto,
} from '../dtos/bundle.dto';

@ApiTags('bundles')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@Controller('admins/bundles')
export class AdminBundlesController {
  constructor(private readonly bundles: BundlesService) {}

  @Get('course-options')
  @ApiOperation({ summary: 'Courses that can go in a bundle of a college, with picker filters' })
  courseOptions(@Query() query: BundleCourseOptionsQueryDto) {
    return this.bundles.courseOptions(query);
  }

  @Get()
  @ApiOperation({ summary: 'Bundles (filter by college and status)' })
  list(@Query() query: AdminBundlesQueryDto) {
    return this.bundles.adminList(query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a bundle' })
  create(@Body() dto: CreateBundleDto) {
    return this.bundles.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'A bundle with its courses and sales' })
  detail(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.bundles.adminDetail(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edit a bundle (courses and discount only before its first sale)' })
  update(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateBundleDto,
  ) {
    return this.bundles.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a bundle that was never sold' })
  remove(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.bundles.remove(id);
  }
}
