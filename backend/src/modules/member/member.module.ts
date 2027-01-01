import { JwtModule } from '@nestjs/jwt';
import { Module } from '@nestjs/common';
import { MemberController } from './member.controller';
import { MemberService } from './member.service';
import { PrismaService } from '../../../database/prisma.service';
import { EventsModule } from '../webSocket/events.module';
import { TypedEventEmitterModule } from '../event-emitter/typed-event-emitter.module';
import { ErpSyncModule } from '../erp-sync/erp-sync.module';

@Module({
  imports: [JwtModule.register({ secret: process.env.JWT_ACCESS_SECRET }), EventsModule, TypedEventEmitterModule, ErpSyncModule],
  controllers: [MemberController],
  providers: [MemberService, PrismaService],
  exports: [MemberService],
})
export class MemberModule {}
