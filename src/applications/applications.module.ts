import { LendGridApplicationsController } from './lendgrid-applications.controller';
import { LendGridApplicationsService } from './lendgrid-applications.service';
import { LendGridSuperAdminGuard } from './lendgrid-super-admin.guard';
import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ApplicationsController } from './applications.controller';
import { ApplicationsService } from './applications.service';
import { Application } from './entities/applications.entity';
import { LoanTracking } from 'src/applications/entities/loanTracking.entity';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Customer } from './entities/customer.entity';
import { CustomerInfo } from './entities/customerInfo.entity';
import { CustomerDocument } from './entities/customerDocuments.entity';
import { Ticket } from 'src/tickets/entities/ticket.entity';
import { User } from 'src/users/entities/user.entity';
import { TeamsModule } from 'src/teams/teams.module';
import { UsersModule } from 'src/users/users.module';

@Module( {
  imports: [
    HttpModule,
    TeamsModule,
    UsersModule,
    TypeOrmModule.forFeature( [
      Application,
      Customer,
      CustomerInfo,
      LoanTracking,
      Ticket,
      CustomerDocument,
      User,
    ] ),
  ],
  controllers: [ ApplicationsController, LendGridApplicationsController ],
  providers: [ ApplicationsService, LendGridApplicationsService, LendGridSuperAdminGuard ],
  exports: [ ApplicationsService ],
} )
export class ApplicationsModule { }
