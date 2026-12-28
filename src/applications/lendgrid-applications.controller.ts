import { Controller, Get, Header, Param, ParseIntPipe, Query, UseGuards, ValidationPipe } from '@nestjs/common';
import { LendGridSuperAdminGuard } from './lendgrid-super-admin.guard';
import { LendGridApplicationsQuery } from './dto/lendgrid-applications.query';
import { LendGridApplicationsService } from './lendgrid-applications.service';

@Controller('api/v1/lendgrid/applications')
@UseGuards(LendGridSuperAdminGuard)
export class LendGridApplicationsController {
  constructor(private readonly applications: LendGridApplicationsService) {}

  @Get('options')
  @Header('Cache-Control', 'private, no-store')
  options() {
    return this.applications.options();
  }

  @Get('ticket-commissions')
  @Header('Cache-Control', 'private, no-store')
  ticketCommissions(@Query('ids') ids: string) {
    return this.applications.ticketCommissions(ids);
  }

  @Get('tickets/:id')
  @Header('Cache-Control', 'private, no-store')
  ticket(@Param('id', ParseIntPipe) id: number) {
    return this.applications.ticket(id);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Query(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })) filters: LendGridApplicationsQuery) {
    return this.applications.list(filters);
  }
}
