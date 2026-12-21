import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ApplicationsController } from './applications.controller';
import { ApplicationsService } from './applications.service';
import { Application } from './entities/applications.entity';
import { LoanTracking } from 'src/applications/entities/loanTracking.entity';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Customer } from './entities/customer.entity';
import { CustomerInfo } from './entities/customerInfo.entity';
import { Ticket } from 'src/tickets/entities/ticket.entity';

@Module( {
  imports: [
    HttpModule,
    TypeOrmModule.forFeature( [ Application, Customer, CustomerInfo, LoanTracking, Ticket ] ),
    JwtModule.registerAsync( {
      imports: [ ConfigModule ],
      inject: [ ConfigService ],
      useFactory: async ( configService: ConfigService ) => ( {
        secret: configService.get<string>( 'JWT_SECRET' ),
      } ),
    } ),
  ],
  controllers: [ ApplicationsController ],
  providers: [ ApplicationsService ],
  exports: [ ApplicationsService ],
} )
export class ApplicationsModule { }
