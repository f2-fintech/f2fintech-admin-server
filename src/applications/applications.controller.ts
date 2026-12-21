import { Controller, Get, Query, Param, Patch, Body, Delete, UseGuards, Req, UnauthorizedException } from '@nestjs/common';

import { ApplicationsService } from './applications.service';
import { UpdateApplicationDto } from './dto/update-application.dto';
import { ResponseFormatter } from 'src/common/utility/responseFormatter';
import { Headers } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';

@Controller('api/v1')
export class ApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) { }

  @Get('get-customer-loan-applications')
  async getLoanApplications(
    @Query('page') page: number,
    @Query('limit') limit: number,
    @Query('appliedBy') appliedBy?: string,
    @Query('aggregatorMemberId') aggregatorMemberId?: string,
    @Query('search') searchTerm?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('companyId') companyIdQuery?: string,
    @Headers('companyid') companyIdString?: string
  ): Promise<any> {
    const finalCompanyId = companyIdQuery || companyIdString;
    const customerApplications = await this.applicationsService.getApplicationData(page, limit, appliedBy, aggregatorMemberId, searchTerm, finalCompanyId, startDate, endDate);
    return ResponseFormatter.success(200, 'Applications Retrieved Successfully', customerApplications);
  }

  @Get('get-customer-full-details/:customerId')
  async getCustomerFullDetails(@Param('customerId') customerId: string) {
    try {
      const customer = await this.applicationsService.getCustomerFullDetails(+customerId);
      return ResponseFormatter.success(200, 'Customer details retrieved successfully', customer);
    } catch (error) {
      return ResponseFormatter.error(error.status || 404, error.message || 'Customer not found');
    }
  }

  @Get('application/count')
  async getApplicationsCount(
    @Query('month') month?: string,
    @Query('year') year?: string,
    @Query('date') date?: string,
    @Query('appliedBy') appliedBy?: string,
    @Headers('Companyid') companyIdString?: string
  ): Promise<any> {
    try {
      const yearNum = year ? parseInt(year, 10) : undefined;
      const count = await this.applicationsService.getApplicationsCount(month, yearNum, date, companyIdString, appliedBy);

      return {
        success: true,
        data: count,
        message: 'Applications count retrieved successfully'
      };
    } catch (error) {
      return {
        success: false,
        data: null,
        message: 'Failed to retrieve applications count',
        error: error.message
      };
    }
  }

  @Get('application/new-count')
  async getNewApplicationsCount(
    @Query('month') month?: string,
    @Query('year') year?: string,
    @Query('date') date?: string,
    @Query('appliedBy') appliedBy?: string,
    @Headers('Companyid') companyIdString?: string
  ) {
    try {
      const yearNum = year ? parseInt(year, 10) : undefined;
      const count = await this.applicationsService.getNewApplicationsCount(month, yearNum, date, companyIdString, appliedBy);

      return {
        success: true,
        data: count,
        message: 'New applications count retrieved successfully'
      };
    } catch (error) {
      return {
        success: false,
        data: null,
        message: 'Failed to retrieve new applications count',
        error: error.message
      };
    }
  }

  @Get('application/new-applications')
  async getNewApplicationsList(
    @Query('limit') limit?: number,
    @Headers('Companyid') companyIdString?: string
  ) {
    try {
      const limitNum = limit ? Number(limit) : 10;
      const applications = await this.applicationsService.getNewApplicationsList(limitNum, companyIdString);
      return {
        success: true,
        data: applications,
        message: 'New applications retrieved successfully'
      };
    } catch (error) {
      return {
        success: false,
        data: [],
        message: 'Failed to retrieve new applications',
        error: error.message
      };
    }
  }

  @Get('application/new-application/:id')
  async getNewApplicationNotificationFormat(
    @Param('id') id: number,
  ) {
    try {
      const application = await this.applicationsService.getNewApplicationNotificationFormat(Number(id));
      if (!application) {
        return {
          success: false,
          data: null,
          message: 'Application not found',
        };
      }
      return {
        success: true,
        data: application,
        message: 'Application retrieved successfully'
      };
    } catch (error) {
      return {
        success: false,
        data: null,
        message: 'Failed to retrieve application',
        error: error.message
      };
    }
  }

  @Patch('update-loan-application/:id')
  async update(
    @Param('id') id: number,
    @Body() updateApplicationDto: UpdateApplicationDto,
  ) {
    try {
      await this.applicationsService.update(
        +id,
        updateApplicationDto,
      );
      return ResponseFormatter.success(200, 'Application updated successfully');
    } catch (error) {
      return ResponseFormatter.error(
        error.status || 500,
        error.message || 'Internal server error',
      );
    }
  }

  @Delete('delete-loan-application/:applicationId')
  async remove(@Param('applicationId') applicationId: number) {
    try {
      if (!applicationId || isNaN(applicationId)) {
        throw new Error('Invalid application ID');
      }

      await this.applicationsService.remove(applicationId); // Changed from delete() to remove()
      return ResponseFormatter.success(200, 'Application deleted successfully');
    } catch (error) {
      console.error('Error deleting application:', error);
      return ResponseFormatter.error(
        error.status || 500,
        error.message || 'Internal server error',
      );
    }
  }

  @Get('customer-birthdays')
  @UseGuards(JwtAuthGuard)
  async getCustomerBirthdays(
    @Req() req: { user?: { id?: number | string; sub?: number | string; omsUserId?: number | string } },
    @Query('windowOnly') windowOnly?: string,
  ) {
    const rawId = req.user?.omsUserId ?? req.user?.id ?? req.user?.sub;
    const appliedBy = Number(rawId);
    if (!Number.isInteger(appliedBy) || appliedBy <= 0) {
      throw new UnauthorizedException('Valid OMS user ID is required');
    }

    const useWindow = windowOnly !== 'false';
    const data = await this.applicationsService.getCustomerBirthdaysByAppliedBy(appliedBy, useWindow);
    return {
      success: true,
      data,
    };
  }

  @Get('applications/has-active')
  async hasActiveApplications(
    @Query('aggregatorMemberId') aggregatorMemberId?: string,
    @Query('companyId') companyIdQuery?: string,
    @Headers('Companyid') companyIdUpper?: string,
    @Headers('companyid') companyIdLower?: string,
  ) {
    const finalCompanyId = companyIdQuery || companyIdUpper || companyIdLower;
    const hasActive = await this.applicationsService.hasActiveApplications(
      finalCompanyId,
      aggregatorMemberId,
    );
    return ResponseFormatter.success(200, 'Active application status retrieved', { hasActive });
  }
}