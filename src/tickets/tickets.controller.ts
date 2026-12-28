import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  UseGuards,
  Query,
  Headers
} from '@nestjs/common';

import { TicketsService } from './tickets.service';
import { TeamsService } from 'src/teams/teams.service';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { UpdateTicketDto } from './dto/update-ticket.dto';

import { RolesGuard } from 'src/common/guards/roles.guard';
import { ResponseFormatter } from 'src/common/utility/responseFormatter';

@Controller('api/v1')
@UseGuards(RolesGuard)
export class TicketsController {
  constructor(
    private readonly ticketsService: TicketsService,
    private readonly teamsService: TeamsService,
  ) { }

  @Post('create-ticket')
  async create(
    @Body() createTicketDto: CreateTicketDto,
    @Headers('Companyid') companyIdString?: string
  ) {
    try {
      const companyId = companyIdString && !isNaN(Number(companyIdString))
        ? Number(companyIdString)
        : null;
      const newTicket = await this.ticketsService.create(createTicketDto, companyId);
      return ResponseFormatter.success(
        newTicket.statusCode || 201,
        newTicket.message || 'Ticket created successfully',
        newTicket.data || null,
      );
    } catch (error) {
      return ResponseFormatter.error(
        error.status || 500,
        error.message || 'Internal server error',
      );
    }
  }

  @Get('get-all-tickets/:userId?')
  async findAllTickets(
    @Query('page') page: number,
    @Query('limit') limit: number,
    @Param('userId') userId?: string | number,
    @Query('aggregatorMemberId') aggregatorMemberId?: string,
    @Query('appliedBy') appliedBy?: string,
    @Query('status') status: string = '',
    @Query('provider') provider: string = '',
    @Query('name') name: string = '',
    @Query('startDate') startDate: string = '',
    @Query('endDate') endDate: string = '',
    @Query('teamScope') teamScope: string = 'false',
    @Query('designation') designation: string = '',
    @Query('memberId') memberId?: string,
    @Headers('Companyid') companyIdString?: string,
    @Query('companyId') queryCompanyId?: string,
    @Query('excludeCompanyId') excludeCompanyIdStr?: string,
    @Query('updatedAfter') updatedAfter?: string,
    @Query('ids') idsStr?: string,
  ): Promise<any> {
    if (updatedAfter !== undefined) {
      const trimmedUpdatedAfter = updatedAfter.trim();
      const isIsoDate =
        /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(
          trimmedUpdatedAfter,
        );
      if (!isIsoDate || isNaN(Date.parse(trimmedUpdatedAfter))) {
        throw new BadRequestException(
          'Invalid updatedAfter parameter. Expected ISO-8601 date/timestamp (e.g. 2026-11-30T18:30:00Z).',
        );
      }
      updatedAfter = trimmedUpdatedAfter;/*  */
    }

    let ids: number[] | undefined = undefined;
    if (idsStr !== undefined) {
      const trimmedIds = idsStr.trim();
      if (!trimmedIds) {
        throw new BadRequestException(
          'Invalid ids parameter. Expected comma-separated positive integers.',
        );
      }
      const tokens = trimmedIds.split(',').map((s) => s.trim());
      if (tokens.some((tok) => !/^\d+$/.test(tok) || Number(tok) <= 0 || !Number.isSafeInteger(Number(tok)))) {
        throw new BadRequestException(
          'Invalid ids parameter. Expected comma-separated positive integers.',
        );
      }
      ids = tokens.map(Number);
    }

    try {
      const rawCompanyId = companyIdString || queryCompanyId;
      const companyId = rawCompanyId && !isNaN(Number(rawCompanyId)) ? Number(rawCompanyId) : null;
      const excludeCompanyId = excludeCompanyIdStr && !isNaN(Number(excludeCompanyIdStr)) ? Number(excludeCompanyIdStr) : null;

      let teamUserIds: number[] | undefined = undefined;
      if (teamScope === 'true' && userId && /^\d+$/.test(String(userId))) {
        const resolvedTeamIds = await this.teamsService.getMemberIdsForTicketFilter(Number(userId), designation);
        teamUserIds =
          memberId && /^\d+$/.test(String(memberId)) && resolvedTeamIds.includes(Number(memberId))
            ? [Number(memberId)]
            : resolvedTeamIds;
      }

      const paginatedTickets = await this.ticketsService.findAllTickets(
        page,
        limit,
        userId,
        aggregatorMemberId,
        appliedBy,
        status,
        provider,
        name,
        startDate,
        endDate,
        companyId,
        teamUserIds,
        excludeCompanyId,
        updatedAfter,
        ids,
      );
      return ResponseFormatter.success(200, 'Tickets Retrieved Successfully', paginatedTickets);
    } catch (error) {
      return ResponseFormatter.error(
        error.status || 500,
        error.message || 'Internal server error',
      );
    }
  }

  @Get('get-ticket/:ticketId')
  async findOne(@Param('ticketId') ticketId: string) {
    try {
      const ticket = await this.ticketsService.findOne(+ticketId);
      return ResponseFormatter.success(
        200,
        'Ticket retrieved successfully',
        ticket,
      );
    } catch (error) {
      return ResponseFormatter.error(
        error.status || 404,
        error.message || 'Ticket not found',
      );
    }
  }

  @Get('get-ticket-with-detail/:ticketId')
  async findTicketWithDetail(@Param('ticketId') ticketId: number) {
    const ticket = await this.ticketsService.findTicketWithDetail(+ticketId);
    return ResponseFormatter.success(200, 'Ticket with Details retrieved successfully', ticket);
  }

  @Patch('update-ticket/:ticketId')
  async update(
    @Param('ticketId') ticketId: number,
    @Body() updateTicketDto: UpdateTicketDto,
  ) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const updatedTicket = await this.ticketsService.update(
        +ticketId,
        updateTicketDto,
      );
      return ResponseFormatter.success(200, 'Ticket updated successfully');
    } catch (error) {
      return ResponseFormatter.error(
        error.status || 500,
        error.message || 'Internal server error',
      );
    }
  }

  @Post('trigger-commission/:ticketId')
  async triggerCommission(@Param('ticketId') ticketId: number) {
    try {
      const result = await this.ticketsService.triggerDisbursementCommission(+ticketId);
      return ResponseFormatter.success(
        result.success ? 200 : 400,
        result.message,
      );
    } catch (error) {
      return ResponseFormatter.error(
        error.status || 500,
        error.message || 'Internal server error',
      );
    }
  }
  @Post('delete-ticket/:ticketId') // Add this endpoint
  async remove(
    @Param('ticketId') ticketId: number,
    @Body() body: { ticketId: number, reason: string, archivedBy: number },
  ) {
    try {
      // Validate the ticketId before proceeding
      if (!ticketId || isNaN(ticketId)) {
        throw new Error('Invalid ticket ID');
      }

      if (!body.reason || body.reason.trim() === '') {
        throw new Error('Reason for deletion is required');
      }
      const deletingReason = body.reason.trim()
      const archivedBy = body.archivedBy

      // Call the service to delete the ticket
      await this.ticketsService.remove(ticketId, deletingReason, archivedBy);


      return ResponseFormatter.success(200, 'Ticket deleted successfully');
    } catch (error) {
      console.error('Error deleting ticket:', error); // Log error for debugging
      return ResponseFormatter.error(
        error.status || 500,
        error.message || 'Internal server error',
      );
    }
  }

  @Post('restore-original-ticket/:archiveId')
  async restoreOriginalTicket(
    @Param('archiveId') archiveId: number,
    @Body() body: { restoredBy?: number },
  ) {
    try {
      const restoredBy = body?.restoredBy;
      const newTicket = await this.ticketsService.restoreOriginalTicket(archiveId, restoredBy);
      return ResponseFormatter.success(
        201,
        'Ticket restored successfully',
        newTicket,
      );
    } catch (error) {
      return ResponseFormatter.error(
        error.status || 500,
        error.message || 'Internal server error',
      );
    }
  }


  @Get('get-all-archived-tickets?')
  async findAllArchivedTickets(
    @Query('page') page: number,
    @Query('limit') limit: number,
    @Query('status') status: string = '',
    @Query('provider') provider: string = '',
    @Query('name') name: string = '',
    @Query('startDate') startDate: string = '',
    @Query('endDate') endDate: string = '',
    @Query('search') search: string = '',
    @Query('userId') userId?: number,
    @Headers('Companyid') companyIdString?: string
  ): Promise<any> {
    try {
      const companyId = companyIdString && !isNaN(Number(companyIdString)) ? Number(companyIdString) : null;

      const paginatedArchivedTickets = await this.ticketsService.findAllArchivedTickets(
        page,
        limit,
        status,
        provider,
        name,
        startDate,
        endDate,
        search,
        companyId,
        userId ? Number(userId) : undefined,
      );
      return ResponseFormatter.success(
        200,
        'Archived Tickets Retrieved Successfully',
        paginatedArchivedTickets
      );
    } catch (error) {
      return ResponseFormatter.error(
        error.status || 500,
        error.message || 'Internal server error',
      );
    }
  }
}
