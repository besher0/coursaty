import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '@/modules/auth/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '@/modules/auth/guards/optional-jwt-auth.guard';
import { RolesGuard } from '@/modules/auth/guards/roles.guard';
import { Roles } from '@/modules/auth/roles.decorator';
import { BundlesService } from '../services/bundles.service';
import { StudentBundlesQueryDto } from '../dtos/bundle.dto';

@ApiTags('bundles')
@ApiBearerAuth()
@Controller('bundles')
export class BundlesController {
  constructor(private readonly bundles: BundlesService) {}

  @Get('me/subscriptions')
  @ApiOperation({ summary: "The student's bundles: active and expired" })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('STUDENT')
  mySubscriptions(@Req() req: any) {
    return this.bundles.mySubscriptions(req.user);
  }

  @Get()
  @ApiOperation({
    summary:
      "Visible bundles of a college (the student's by default), filtered by year and semester",
  })
  @UseGuards(OptionalJwtAuthGuard)
  list(@Query() query: StudentBundlesQueryDto, @Req() req: any) {
    return this.bundles.list(req.user, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'A bundle with its courses and the student\'s own price' })
  @UseGuards(OptionalJwtAuthGuard)
  detail(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() req: any,
  ) {
    return this.bundles.detail(req.user, id);
  }
}
