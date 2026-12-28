import { Controller, Get, Query, Param, Patch, Body, Delete, ForbiddenException, UnauthorizedException, HttpException, UseGuards, Req } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { ApplicationsService } from './applications.service';
import { UpdateApplicationDto } from './dto/update-application.dto';
import { ResponseFormatter } from 'src/common/utility/responseFormatter';
import { Headers } from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';

@Controller('api/v1')
export class ApplicationsController {
  constructor(
    private readonly applicationsService: ApplicationsService,
    private readonly jwtService: JwtService,
  ) { }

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
    @Query('teamScope') teamScope?: string,
    @Query('memberId') memberId?: string,
    @Query('designation') designation?: string,
    @Headers('companyid') companyIdString?: string
  ): Promise<any> {
    const finalCompanyId = companyIdQuery || companyIdString;
    const customerApplications = await this.applicationsService.getApplicationData(
      page,
      limit,
      appliedBy,
      aggregatorMemberId,
      searchTerm,
      finalCompanyId,
      startDate,
      endDate,
      teamScope === 'true',
      memberId,
      designation,
    );
    return ResponseFormatter.success(200, 'Applications Retrieved Successfully', customerApplications);
  }

  @Get('get-customer-full-details/:customerId')
  async getCustomerFullDetails(
    @Param('customerId') customerId: string,
    @Query('applicationId') applicationId?: string,
  ) {
    try {
      const appIdNum = applicationId && /^\d+$/.test(applicationId) ? Number(applicationId) : undefined;
      const customer = await this.applicationsService.getCustomerFullDetails(+customerId, appIdNum);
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

  @Delete('delete-document/:documentId')
  async deleteDocument(
    @Param('documentId') documentId: string,
    @Headers('x-access-token') xAccessToken?: string,
    @Headers('authorization') authorization?: string,
  ) {
    try {
      const docId = Number(documentId);
      if (!Number.isFinite(docId) || docId <= 0) {
        throw new HttpException('Valid document ID is required', 400);
      }

      const bearerToken = authorization?.startsWith('Bearer ')
        ? authorization.slice(7).trim()
        : undefined;
      const token = (xAccessToken || bearerToken || '').trim();
      if (!token) {
        throw new UnauthorizedException('Authentication token is required');
      }

      let payload: any;
      try {
        payload = await this.jwtService.verifyAsync(token);
      } catch {
        throw new UnauthorizedException('Invalid or expired token');
      }

      const actor = await this.applicationsService.verifyDocumentDeletePermission(Number(payload?.id), payload?.role);
      if (!actor) {
        throw new ForbiddenException('Only Admin or Operations users can delete documents');
      }

      await this.applicationsService.deleteCustomerDocument(docId);
      return ResponseFormatter.success(200, 'Document deleted successfully', { id: docId });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      console.error('Error deleting document:', error);
      throw new HttpException(error?.message || 'Internal server error', error?.status || 500);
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