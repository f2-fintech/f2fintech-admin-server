import { Req } from '@nestjs/common';
import { MobileSessions } from './mobile-sessions';
import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  UseGuards,
  Query,
  BadRequestException,
  Headers
} from '@nestjs/common';

import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { LoginUserDto } from './dto/login-user.dto';
import { ResponseFormatter } from 'src/common/utility/responseFormatter';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Status } from './entities/user.entity';
// import { Roles } from 'src/common/decorators/roles.decorator';
// import { Role } from 'src/common/enum/role.enum';

@Controller( 'api/v1' )
@UseGuards( RolesGuard )
export class UsersController {
  constructor ( private readonly usersService: UsersService, private readonly sessions: MobileSessions ) { }

  @Post( 'create-user' )
  async create ( @Body() createUserDto: CreateUserDto ) {
    const newUser = await this.usersService.create( createUserDto );
    return ResponseFormatter.success( 201, 'User Created Successfully', newUser );
  }

  @Post( 'login' )
  async login ( @Req() req: any, @Body() loginUserDto: LoginUserDto ) {
    const portal = loginUserDto.portal || (req?.headers?.['x-lendgrid-mobile'] === '1' ? 'lendgrid' : undefined);
    const token = await this.usersService.login( { ...loginUserDto, portal } );
    await this.sessions.attach(token, req);
    return ResponseFormatter.success( 200, 'Login Successful', token );
  }

  @Get( 'get-users' )
  async findAll (
    @Query( 'page' ) page: number = 1,
    @Query( 'limit' ) limit: number = 100,
    @Query( 'status' ) status: Status = Status.ACTIVE,
    @Query( 'search' ) search?: string,
    @Query( 'role' ) role?: string,
    @Headers( 'userrole' ) userRole?: string,
  ): Promise<any> {
    const users = await this.usersService.findAll(
      page,
      limit,
      status,
      userRole,
      search,
      role,
    );

    return ResponseFormatter.success(
      200,
      'Users Retrieved Successfully',
      users,
    );
  }


  @Get( 'get-inactive-users' )
  async findInactiveUsers (
    @Query( 'page' ) page: number,
    @Query( 'limit' ) limit: number,
    @Headers( 'userrole' ) userRole?: string,
  ): Promise<any> {
    const users = await this.usersService.findAll( page, limit, Status.INACTIVE, userRole );
    return ResponseFormatter.success( 200, 'Inactive Users Retrieved Successfully', users );
  }

  @Get( 'get-user-by-id/:id' )
  async findOne ( @Param( 'id' ) id: number ) {
    const user = await this.usersService.findOne( id );
    return ResponseFormatter.success( 200, 'User Retrieved Successfully', user );
  }

  @Get( 'get-user-name/:id' )
  async findUserName ( @Param( 'id' ) id: number ) {
    const user = await this.usersService.findUserName( id );
    return ResponseFormatter.success( 200, 'User Retrieved Successfully', user );
  }

  @Patch( 'update-user' )
  async update ( @Body() updateUserDto: UpdateUserDto ) {
    const updatedUser = await this.usersService.update( updateUserDto );
    return ResponseFormatter.success( 200, 'User Updated Successfully', updatedUser );
  }

  @Post( 'forgot-password' )
  async forgotPassword( @Body( 'email' ) email: string ) {
    if ( !email ) {
      throw new BadRequestException( 'Email is required' );
    }
    const response = await this.usersService.forgotPassword( email );
    return ResponseFormatter.success( 200, response.message, null );
  }

  @Post( 'reset-password' )
  async resetPassword( @Body() body: any ) {
    const { token, newPassword } = body;
    if ( !token || !newPassword ) {
      throw new BadRequestException( 'Token and newPassword are required' );
    }
    const response = await this.usersService.resetPassword( token, newPassword );
    return ResponseFormatter.success( 200, response.message, null );
  }
}
