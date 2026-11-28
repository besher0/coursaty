import { Body, Controller, Delete, Get, Header, Headers, Param, ParseUUIDPipe, Patch, Post, Query, Req, StreamableFile, UploadedFile, UseGuards, UseInterceptors, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { LecturesService } from '../services/lectures.service';
import { CreateLectureDto } from '../dtos/create-lecture.dto';
import { CreateLectureFileDto } from '../dtos/create-lecture-file.dto';
import { UpdateLectureFileDto } from '../dtos/update-lecture-file.dto';
import { UpdateLectureDto } from '../dtos/update-lecture.dto';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { UpdateVideoDto } from '../dtos/update-video.dto';
import { CreateVideoDto } from '../dtos/create-video.dto';
import { UploadVideoDto } from '../dtos/upload-video.dto';
import { CreateQuestionDto } from '../dtos/create-question.dto';
import { UpdateQuestionDto } from '../dtos/update-question.dto';
import { CreateVideoSegmentDto } from '../dtos/create-video-segment.dto';
import { UpdateVideoSegmentDto } from '../dtos/update-video-segment.dto';
import { InitTusVideoUploadDto } from '../dtos/init-tus-video-upload.dto';
import { CompleteTusVideoUploadDto } from '../dtos/complete-tus-video-upload.dto';
import { RefreshTusVideoUploadDto } from '../dtos/refresh-tus-video-upload.dto';
import { UploadLectureFileDto } from '../dtos/upload-lecture-file.dto';
import { BUNNY_STREAM_RESOLUTIONS } from '@/shared/bunny/bunny-resolution.constants';
import { OptionalJwtAuthGuard } from '@/modules/auth/guards/optional-jwt-auth.guard';
import { LEGACY_FILE_NOTICE_PDF } from '../legacy-file-notice';

@ApiTags('lectures')
@ApiBearerAuth()
@Controller('lectures')
export class LecturesController {
  constructor(private readonly lectures: LecturesService) {}

  @Post()
  @ApiOperation({ summary: 'Create lecture' })
  @ApiOkResponse({ description: 'Lecture created' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  create(@Body() dto: CreateLectureDto, @Req() req: any) {
    return this.lectures.createLecture(dto, req.user);
  }

  @Get('course/:courseId')
  @ApiOperation({ summary: 'List lectures for course' })
  @ApiParam({ name: 'courseId', type: String, format: 'uuid', description: 'Course UUID' })
  @UseGuards(JwtAuthGuard)
  list(@Param('courseId', new ParseUUIDPipe({ version: '4' })) courseId: string, @Req() req: any) {
    return this.lectures.listLectures(courseId, req.user);
  }

  @Get(':lectureId/details')
  @ApiOperation({ summary: 'Get lecture details with files, videos, and automated questions' })
  @ApiQuery({ name: 'deviceId', required: false, description: 'Optional guest device id' })
  @UseGuards(OptionalJwtAuthGuard)
  getDetails(
    @Param('lectureId', new ParseUUIDPipe({ version: '4' })) lectureId: string,
    @Query('deviceId') deviceId?: string,
    @Req() req?: any,
  ) {
    return this.lectures.getLectureDetails(lectureId, req?.user, deviceId);
  }

  @Get(':lectureId/desktop-details')
  @ApiOperation({
    summary:
      'Lecture details for the Windows student app: files only (no videos, no automated questions)',
  })
  @ApiQuery({ name: 'deviceId', required: false, description: 'Optional guest device id' })
  @UseGuards(OptionalJwtAuthGuard)
  getDesktopDetails(
    @Param('lectureId', new ParseUUIDPipe({ version: '4' })) lectureId: string,
    @Query('deviceId') deviceId?: string,
    @Req() req?: any,
  ) {
    return this.lectures.getLectureDetails(lectureId, req?.user, deviceId, {
      includeVideos: false,
      includeQuestions: false,
    });
  }

  @Patch(':lectureId')
  @ApiOperation({ summary: 'Update lecture' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  update(@Param('lectureId', new ParseUUIDPipe({ version: '4' })) lectureId: string, @Body() body: UpdateLectureDto, @Req() req: any) {
    return this.lectures.updateLecture(lectureId, body, req.user);
  }

  @Delete(':lectureId')
  @ApiOperation({ summary: 'Delete lecture (owner or admin only)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  remove(@Param('lectureId', new ParseUUIDPipe({ version: '4' })) lectureId: string, @Req() req: any) {
    return this.lectures.deleteLecture(lectureId, req.user);
  }

  @Post(':lectureId/files')
  @ApiOperation({ summary: 'Upload lecture file to Bunny storage' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        size: { type: 'string' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file'))
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  uploadFile(
    @Param('lectureId', new ParseUUIDPipe({ version: '4' })) lectureId: string,
    @UploadedFile() file: any,
    @Body() body: UploadLectureFileDto,
    @Req() req: any,
  ) {
    if (body && body.size !== undefined && body.size !== null) body.size = String(body.size);
    return this.lectures.uploadLectureFile(lectureId, file, body, req.user);
  }

  @Post('files')
  @ApiOperation({ summary: 'Create lecture file by URL' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  createFile(@Body() dto: CreateLectureFileDto, @Req() req: any) {
    return this.lectures.createLectureFile(dto, req.user);
  }

  @Post('files/:fileId/access-session')
  @ApiOperation({
    summary:
      'Permission to read one lecture file (gateway URL + short-lived token for X-Coursaty-Playback-Session)',
  })
  @UseGuards(OptionalJwtAuthGuard)
  createFileAccessSession(
    @Param('fileId', new ParseUUIDPipe({ version: '4' })) fileId: string,
    @Body() body?: { deviceId?: string },
    @Req() req?: any,
  ) {
    return this.lectures.createFileAccessSession(fileId, req?.user, body?.deviceId);
  }

  @Delete('files/:id')
  @ApiOperation({ summary: 'Delete lecture file (owner or admin only)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  removeFile(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Req() req: any) {
    return this.lectures.deleteLectureFile(id, req.user);
  }

  @Patch('files/:id')
  @ApiOperation({ summary: 'Update lecture file metadata (owner or admin only)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  updateFile(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Body() dto: UpdateLectureFileDto, @Req() req: any) {
    return this.lectures.updateLectureFile(id, dto, req.user);
  }


  @Post('videos')
  @ApiOperation({ summary: 'Create video for lecture' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  createVideo(@Body() dto: CreateVideoDto, @Req() req: any) {
    return this.lectures.createVideo(dto, req.user);
  }

  @Post(':lectureId/videos/upload')
  @ApiOperation({ summary: 'Upload lecture video to Bunny Stream' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        videoName: { type: 'string' },
        description: { type: 'string' },
        isFree: { type: 'boolean' },
        duration: { type: 'integer', minimum: 0, description: 'Video duration in seconds' },
        sortOrder: { type: 'number' },
        size: { type: 'string' },
        preferredResolution: { type: 'string', enum: [...BUNNY_STREAM_RESOLUTIONS] },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file'))
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  uploadVideo(
    @Param('lectureId', new ParseUUIDPipe({ version: '4' })) lectureId: string,
    @UploadedFile() file: any,
    @Body() body: UploadVideoDto,
    @Req() req: any,
  ) {
    if (body && body.size !== undefined && body.size !== null) body.size = String(body.size);
    return this.lectures.uploadLectureVideo(lectureId, file, body, req.user);
  }

  @Post(':lectureId/videos/tus/init')
  @ApiOperation({ summary: 'Initialize Bunny TUS resumable upload for lecture video' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  initTusUpload(
    @Param('lectureId', new ParseUUIDPipe({ version: '4' })) lectureId: string,
    @Body() body: InitTusVideoUploadDto,
    @Req() req: any,
  ) {
    return this.lectures.initTusVideoUpload(lectureId, body, req.user);
  }

  @Post(':lectureId/videos/tus/complete')
  @ApiOperation({ summary: 'Finalize Bunny TUS upload and create lecture video record' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  completeTusUpload(
    @Param('lectureId', new ParseUUIDPipe({ version: '4' })) lectureId: string,
    @Body() body: CompleteTusVideoUploadDto,
    @Req() req: any,
  ) {
    return this.lectures.completeTusVideoUpload(lectureId, body, req.user);
  }

  @Post(':lectureId/videos/tus/refresh')
  @ApiOperation({ summary: 'Refresh Bunny TUS signature for an existing lecture videoId' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  refreshTusUpload(
    @Param('lectureId', new ParseUUIDPipe({ version: '4' })) lectureId: string,
    @Body() body: RefreshTusVideoUploadDto,
    @Req() req: any,
  ) {
    return this.lectures.refreshTusVideoUpload(lectureId, body, req.user);
  }

  @Patch('videos/:id')
  @ApiOperation({ summary: 'Update video metadata (owner or admin only)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  updateVideo(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Body() dto: UpdateVideoDto, @Req() req: any) {
    return this.lectures.updateVideo(id, dto, req.user);
  }

  @Delete('videos/:id')
  @ApiOperation({ summary: 'Delete video and related records (owner or admin only)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  deleteVideo(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Req() req: any) {
    return this.lectures.deleteVideo(id, req.user);
  }

  @Post('videos/:videoId/segments')
  @ApiOperation({ summary: 'Create a video segment (owner or admin only)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  createVideoSegment(
    @Param('videoId', new ParseUUIDPipe({ version: '4' })) videoId: string,
    @Body() dto: CreateVideoSegmentDto,
    @Req() req: any,
  ) {
    return this.lectures.createVideoSegment(videoId, dto, req.user);
  }

  @Get('videos/:videoId/segments')
  @ApiOperation({ summary: 'List video segments' })
  @UseGuards(JwtAuthGuard)
  listVideoSegments(
    @Param('videoId', new ParseUUIDPipe({ version: '4' })) videoId: string,
    @Req() req: any,
  ) {
    return this.lectures.listVideoSegments(videoId, req.user);
  }

  @Patch('videos/:videoId/segments/:segmentId')
  @ApiOperation({ summary: 'Update a video segment (owner or admin only)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  updateVideoSegment(
    @Param('videoId', new ParseUUIDPipe({ version: '4' })) videoId: string,
    @Param('segmentId', new ParseUUIDPipe({ version: '4' })) segmentId: string,
    @Body() dto: UpdateVideoSegmentDto,
    @Req() req: any,
  ) {
    return this.lectures.updateVideoSegment(videoId, segmentId, dto, req.user);
  }

  @Delete('videos/:videoId/segments/:segmentId')
  @ApiOperation({ summary: 'Delete a video segment (owner or admin only)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  deleteVideoSegment(
    @Param('videoId', new ParseUUIDPipe({ version: '4' })) videoId: string,
    @Param('segmentId', new ParseUUIDPipe({ version: '4' })) segmentId: string,
    @Req() req: any,
  ) {
    return this.lectures.deleteVideoSegment(videoId, segmentId, req.user);
  }

  @Post(':lectureId/questions')
  @ApiOperation({ summary: 'Create question with options for lecture' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  createQuestion(@Param('lectureId', new ParseUUIDPipe({ version: '4' })) lectureId: string, @Body() dto: CreateQuestionDto, @Req() req: any) {
    return this.lectures.createQuestion({ ...dto, lectureId }, req.user);
  }

  @Get(':lectureId/questions')
  @ApiOperation({ summary: 'List questions for lecture' })
  @UseGuards(JwtAuthGuard)
  listQuestions(@Param('lectureId', new ParseUUIDPipe({ version: '4' })) lectureId: string, @Req() req: any) {
    return this.lectures.listQuestions(lectureId, req.user);
  }

  @Patch('questions/:id')
  @ApiOperation({ summary: 'Update question' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  updateQuestion(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Body() dto: UpdateQuestionDto, @Req() req: any) {
    return this.lectures.updateQuestion(id, dto, req.user);
  }

  @Delete('questions/:id')
  @ApiOperation({ summary: 'Delete question' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('TEACHER', 'ADMIN')
  deleteQuestion(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string, @Req() req: any) {
    return this.lectures.deleteQuestion(id, req.user);
  }
}

@ApiTags('internal-file-edge')
// Called by the Bunny edge script, not the app: keeps its unversioned path.
@Controller({ path: 'internal/file-edge', version: VERSION_NEUTRAL })
export class InternalFileEdgeController {
  constructor(private readonly lectures: LecturesService) {}

  @Post('authorize')
  @ApiOperation({ summary: 'Authorize Bunny Edge lecture file fetches' })
  authorize(
    @Headers('x-edge-auth') edgeSecret: string | undefined,
    @Body() body: any,
  ) {
    return this.lectures.authorizeFileEdgeRequest({
      edgeSecret,
      sessionToken: body?.sessionToken,
      method: body?.method,
      fileId: body?.fileId,
    });
  }
}

/**
 * The "update the app" page that app versions from before protected files
 * open instead of a lecture file (see legacy-file-notice.ts). Public: those
 * versions read it like any file link, with no session.
 */
@ApiTags('Lectures')
@Controller('files')
export class LegacyFileNoticeController {
  @Get('update-required.pdf')
  @ApiOperation({
    summary:
      'One-page PDF asking users of old app versions to update (served as their file link once files are protected)',
  })
  @Header('Content-Type', 'application/pdf')
  @Header('Content-Disposition', 'inline; filename="update-required.pdf"')
  @Header('Cache-Control', 'public, max-age=86400')
  updateRequired() {
    return new StreamableFile(LEGACY_FILE_NOTICE_PDF);
  }
}
