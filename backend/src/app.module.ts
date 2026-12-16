import { InlineImagesController } from '../common/inline-images';
import { Module, MiddlewareConsumer, NestModule } from '@nestjs/common'; // Importez MiddlewareConsumer et NestModule
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { MailerModule } from '@nestjs-modules/mailer';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { HandlebarsAdapter } from '@nestjs-modules/mailer/dist/adapters/handlebars.adapter';

import { AppController } from './app.controller';
import { AppService } from './app.service';
import { UserModule } from './modules/user/user.module';
import { AuthModule } from 'src/modules/auth/auth.module';
import { EventsModule } from 'src/modules/webSocket/events.module';
import { JournalModule } from 'src/modules/journal/journal.modal';
import { MemberModule } from 'src/modules/member/member.module';
import { PriceModule } from './modules/price/price.module';
import { PrismaService } from 'database/prisma.service';
import { AbonnementModule } from './modules/abonnement/abonnement.module';
import { SecurityMiddleware } from 'common/guards/securityMiddlewera';
import { ExpensesModule } from './modules/expense/expense.module';
import { ProductsModule } from './modules/product/product.module';
import { FacilityModule } from './modules/facility/facility.module';
import { BookingController } from './proxy/booking.controller';
import { ProxyService } from './proxy/proxy.service';
import { BookingModule } from './proxy/book.module';
import { ProxyModule } from './proxy/proxy.module';
import { MobileModule } from './modules/mobile/mobile.module';
import { OpsEventsModule } from './modules/ops-events/ops-events.module';
import { CaisseModule } from './modules/caisse/caisse.module';
import { GroupsModule } from './modules/groups/groups.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { SpaceEventsModule } from './modules/events/events.module';
import { SurveysModule } from './modules/surveys/surveys.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AdvisorModule } from './modules/advisor/advisor.module';
import { PromotionModule } from './modules/promotion/promotion.module';
import { StockModule } from './modules/stock/stock.module';
import { StaffModule } from './modules/staff/staff.module';
import { DeskTasksModule } from './modules/desk-tasks/desk-tasks.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ConfigModule.forRoot(), // Charge les variables d'environnement
    EventEmitterModule.forRoot(),
    MailerModule.forRootAsync({
      imports: [ConfigModule], // Utilise ConfigModule pour injecter ConfigService
      useFactory: async (configService: ConfigService) => ({
        transport: {
          host: configService.get<string>('MAILER_HOST'), // Exemple : 'smtp.gmail.com'
          port: configService.get<number>('MAILER_PORT'), // Exemple : 587
          secure: true, // true pour le port 465, false pour les autres ports
          auth: {
            user: configService.get<string>('MAILER_USER'), // Votre adresse e-mail
            pass: configService.get<string>('MAILER_PASSWORD'), // Votre mot de passe e-mail
          },
        },
        defaults: {
          from: `"No Reply" <${configService.get<string>('MAILER_FROM')}>`, // Adresse e-mail par défaut
        },
        template: {
          dir: process.cwd() + '/src/templates', // Chemin absolu vers le dossier templates
          adapter: new HandlebarsAdapter(),
          options: {
            strict: true,
          },
        },
      }),
      inject: [ConfigService], // Injecte ConfigService dans useFactory
    }),
    UserModule,
    AuthModule,
    EventsModule,
    JournalModule,
    MemberModule,
    PriceModule,
    AbonnementModule,
    ExpensesModule,
    ProductsModule,
    FacilityModule,
    BookingModule,
    ProxyModule,
    MobileModule,
    OpsEventsModule,
    CaisseModule,
    GroupsModule,
    OrganizationsModule,
    SpaceEventsModule,
    SurveysModule,
    AnalyticsModule,
    AdvisorModule,
    PromotionModule,
    StockModule,
    StaffModule,
    DeskTasksModule,
  ],
  controllers: [AppController, InlineImagesController],
  providers: [AppService, PrismaService],
})
export class AppModule implements NestModule {
  // Implémentez NestModule
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(SecurityMiddleware).forRoutes('auth');
  }
}
