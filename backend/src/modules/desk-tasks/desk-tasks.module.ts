import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PrismaService } from 'database/prisma.service';
import { StockModule } from '../stock/stock.module';
import { DeskTasksController } from './desk-tasks.controller';
import { DeskTasksService } from './desk-tasks.service';

@Module({
  imports: [StockModule, JwtModule.register({ secret: process.env.JWT_ACCESS_SECRET })],
  controllers: [DeskTasksController],
  providers: [DeskTasksService, PrismaService],
  exports: [DeskTasksService],
})
export class DeskTasksModule {}
