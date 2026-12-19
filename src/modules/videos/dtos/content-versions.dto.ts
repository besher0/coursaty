import { ApiProperty } from "@nestjs/swagger";
import { ArrayMaxSize, IsArray, IsUUID } from "class-validator";

export class VideoContentVersionsDto {
  @ApiProperty({ type: [String], description: "Ids of the downloaded videos" })
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID("4", { each: true })
  videoIds: string[];
}
