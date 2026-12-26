import { MobileSessionController, MobileSessions } from './mobile-sessions';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { User } from './entities/user.entity';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { ConfigModule, ConfigService } from '@nestjs/config';

@Module( {
  imports: [
    TypeOrmModule.forFeature( [ User ] ),
    JwtModule.registerAsync( {
      imports: [ ConfigModule ],
      inject: [ ConfigService ],
      useFactory: async ( configService: ConfigService ) => {
        return {
          secret: configService.get<string>( 'JWT_SECRET' ),
          signOptions: { expiresIn: configService.get<string>( 'JWT_EXPIRY' ) },
        };
      },
    } ),
  ],
  controllers: [ UsersController, MobileSessionController ],
  providers: [ UsersService, MobileSessions ],
  exports: [ UsersService, JwtModule ],
} )
export class UsersModule { }
