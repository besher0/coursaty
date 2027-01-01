import { Body, Controller, Get, Headers, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthService } from '../services/auth.service';
import { RegisterDto } from '../dtos/register.dto';
import { LoginDto } from '../dtos/login.dto';
import { RegisterCompleteDto } from '../dtos/register-complete.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../guards/optional-jwt-auth.guard';
import { LOGIN_DEVICE_HEADER } from '../student-device-lock';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @ApiBearerAuth()
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({ summary: 'Register user for an existing profile (legacy)' })
  @ApiOkResponse({ description: 'User registered' })
  async register(@Body() dto: RegisterDto, @Req() req: any) {
    return this.auth.register(dto, req.user);
  }

  @Post('register-complete')
  @ApiBearerAuth()
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({ summary: 'Create account and student, teacher, or admin profile in one transaction' })
  @ApiOkResponse({ description: 'Account and profile created' })
  async registerComplete(@Body() dto: RegisterCompleteDto, @Req() req: any) {
    return this.auth.registerComplete(dto, req.user);
  }

  @Post('login')
  @ApiOperation({ summary: 'Login and get JWT' })
  @ApiOkResponse({ description: 'JWT token returned' })
  async login(
    @Body() dto: LoginDto,
    @Headers(LOGIN_DEVICE_HEADER) headerDeviceId?: string,
  ) {
    return this.auth.login(dto, headerDeviceId);
  }

  /**
   * Whether this session still works. The apps ask on start, on coming back
   * and every few minutes, and sign out on the 401 the JWT check answers when
   * the session ended (password reset, student device reset, deleted account).
   */
  @Get('session')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Check that the current session is still valid' })
  @ApiOkResponse({ description: '{ active: true }; 401 when the session ended' })
  session() {
    return { active: true };
  }
}
