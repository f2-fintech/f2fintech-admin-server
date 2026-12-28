import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Brackets, Repository, In } from 'typeorm';

import { Application } from './entities/applications.entity';
import { LoanTracking } from 'src/applications/entities/loanTracking.entity';
import { UpdateApplicationDto } from './dto/update-application.dto';
import { Customer } from './entities/customer.entity';
import { CustomerInfo } from './entities/customerInfo.entity';
import { CustomerDocument } from './entities/customerDocuments.entity';
import { Ticket } from 'src/tickets/entities/ticket.entity';
import { User } from 'src/users/entities/user.entity';
import { TeamsService } from 'src/teams/teams.service';

export interface PaginationResult {
  results: any[];
  count: number;
  pages: number;
  errorMessage?: string;
}

@Injectable()
export class ApplicationsService {
  prisma: any;
  constructor(
    private readonly httpService: HttpService,
    @InjectRepository(LoanTracking)
    private readonly loanTrackingRepository: Repository<LoanTracking>,
    @InjectRepository(Application)
    private readonly applicationRepository: Repository<Application>,
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    @InjectRepository(CustomerInfo)
    private readonly customerInfoRepository: Repository<CustomerInfo>,
    @InjectRepository(CustomerDocument)
    private readonly customerDocumentRepository: Repository<CustomerDocument>,
    @InjectRepository(Ticket)
    private readonly ticketRepository: Repository<Ticket>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @Optional()
    private readonly teamsService?: TeamsService,
  ) { }


  async getApplicationData(
    page: number,
    limit: number,
    appliedBy?: string,
    aggregatorMemberId?: string,
    searchTerm?: string,
    companyId?: string,
    startDate?: string,
    endDate?: string,
    teamScope?: boolean,
    memberId?: string,
    designation?: string,
  ): Promise<PaginationResult> {
    page = Number(page) || 1;
    limit = Number(limit) || 10;
    const skip = (page - 1) * limit;

    // Create query builder
    const queryBuilder = this.applicationRepository
      .createQueryBuilder('application')
      .leftJoinAndSelect('application.customer', 'customer')
      .leftJoinAndSelect('customer.info', 'info')
      .leftJoinAndSelect(
        'customer.customerDocuments',
        'documents',
        'documents.customer_application_id = application.id'                     // explicit condition
      )
      .leftJoinAndSelect(
        'application.loanTracking',
        'loanTracking',
        'loanTracking.customer_application_id = application.id'   // explicit condition
      )
      .leftJoinAndSelect('application.company', 'company')
      .where('application.is_picked = :isPicked', { isPicked: 0 });

    if (companyId && Number(companyId) !== 101) {
      queryBuilder.andWhere('application.company_id = :company_id', { company_id: Number(companyId) });
    }

    // Add appliedBy condition if provided (with optional Manager / TL team scoping)
    if (appliedBy) {
      if (teamScope && /^\d+$/.test(String(appliedBy)) && this.teamsService) {
        const teamIds = await this.teamsService.getMemberIdsForTicketFilter(
          Number(appliedBy),
          designation,
          'sales',
        );
        const scopedIds =
          memberId && /^\d+$/.test(String(memberId)) && teamIds.includes(Number(memberId))
            ? [Number(memberId)]
            : teamIds;
        queryBuilder.andWhere('application.applied_by IN (:...appliedBy)', { appliedBy: scopedIds });
      } else if (typeof appliedBy === 'string' && appliedBy.includes(',')) {
        queryBuilder.andWhere('application.applied_by IN (:...appliedBy)', { appliedBy: appliedBy.split(',').map(Number) });
      } else {
        queryBuilder.andWhere('application.applied_by = :appliedBy', { appliedBy: Number(appliedBy) });
      }
    }

    // Add aggregatorMemberId condition if provided
    if (aggregatorMemberId) {
      queryBuilder.andWhere('application.aggregator_member_id = :aggregatorMemberId', { aggregatorMemberId });
    }

    // Add search conditions if searchTerm is provided
    if (searchTerm && searchTerm.trim() !== '') {
      const searchPattern = `%${searchTerm.toLowerCase()}%`;
      queryBuilder.andWhere(
        new Brackets(qb => {
          qb.where('LOWER(customer.name) LIKE :search', { search: searchPattern })
            .orWhere('customer.contact LIKE :search', { search: searchPattern })
            .orWhere('info.pan LIKE :search', { search: searchPattern })
            .orWhere('CAST(application.application_no AS CHAR) LIKE :search', { search: searchPattern });
        })
      );
    }

    // Add date range filter if startDate or endDate provided
    if (startDate && endDate) {
      const start = new Date(startDate);
      start.setHours(0, 0, 0, 0);
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      queryBuilder.andWhere('application.application_date BETWEEN :start AND :end', { start, end });
    } else if (startDate) {
      const start = new Date(startDate);
      start.setHours(0, 0, 0, 0);
      queryBuilder.andWhere('application.application_date >= :start', { start });
    } else if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      queryBuilder.andWhere('application.application_date <= :end', { end });
    } else {
      // Default to current month if no dates are provided, matching tickets behavior
      queryBuilder.andWhere('application.application_date >= DATE_FORMAT(NOW(), :startOfMonth)', {
        startOfMonth: '%Y-%m-01 00:00:00',
      });
      queryBuilder.andWhere('application.application_date <= DATE_FORMAT(LAST_DAY(NOW()), :endOfMonth)', {
        endOfMonth: '%Y-%m-%d 23:59:59',
      });
    }

    // Get results and count
    const [applications, totalCount] = await queryBuilder
      .orderBy('application.application_date', 'DESC')
      .skip(skip)
      .take(limit)
      .getManyAndCount();

    const userNameMap = this.teamsService
      ? await this.teamsService.getUserNamesByIds(applications.map((a) => a.applied_by))
      : new Map<number, string>();

    // Map results
    const results = applications.map((application) => {
      const { customer, loanTracking, amount, loan_category, provider, tenure, application_date, id } = application;

      return {
        customerId: customer?.id ?? 'No ID',
        customerName: customer?.name ?? 'No Name',
        customerEmail: customer?.email ?? 'No Email',
        customerContact: customer?.contact ?? 'No Contact',
        customerPAN: customer?.info?.pan ?? 'No PAN', // Add this line to verify PAN
        applicationProvider: provider ?? 'No provider available',
        applicationAmount: amount,
        loanCategory: loan_category,
        applicationTenure: tenure,
        applicationDate: application_date,
        applicationId: id,
        applicationNumber: application.application_no,
        loanType: application.loan_type,
        leadType: application.lead_type,
        loanStatus: loanTracking[0]?.status ?? 'No status available',
        customerDesignation: customer?.info?.employment_type ?? 'Not available',
        customerProfileImage: (customer?.customerDocuments ?? [])
          ?.filter(doc => doc.type === 'profile photo')
          .map(doc => doc.document_url) ?? ['No image available'],
        customerLocation: customer?.info?.city ?? 'No location available',
        customerState: customer?.info?.state ?? 'No location available',
        companyId: application.company_id ?? 'No company',
        companyName: application.company?.name ?? 'Financial Freedom',
        existingLoans: application.existing_loans,
        source: application.source,
        appliedBy: application.applied_by ?? null,
        appliedByName: application.applied_by ? (userNameMap.get(Number(application.applied_by)) ?? null) : null,
      };
    });

    return {
      results,
      count: totalCount,
      pages: Math.ceil(totalCount / limit),
    };
  }

  private getMonthNumber(monthName: string): number {
    const months = {
      'January': 1, 'February': 2, 'March': 3, 'April': 4,
      'May': 5, 'June': 6, 'July': 7, 'August': 8,
      'September': 9, 'October': 10, 'November': 11, 'December': 12
    };
    return months[monthName] || 1;
  }

  async getApplicationsCount(month?: string, year?: number, date?: string, company_id?: string, appliedBy?: string): Promise<number> {
    const whereCondition: any = {};
    if (company_id && Number(company_id) !== 101) {
      whereCondition.company_id = Number(company_id);
    }

    // Filter by the user who applied (sales dashboard scoping)
    if (appliedBy) {
      if (typeof appliedBy === 'string' && appliedBy.includes(',')) {
        whereCondition.applied_by = In(appliedBy.split(',').map(Number));
      } else {
        whereCondition.applied_by = Number(appliedBy);
      }
    }

    if (date) {
      // Filter by exact date
      const parsedDate = new Date(date);
      const startOfDay = new Date(parsedDate);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(parsedDate);
      endOfDay.setHours(23, 59, 59, 999);
      whereCondition.application_date = Between(startOfDay, endOfDay);

    } else if (month && year) {
      // Filter by month
      const monthNumber = this.getMonthNumber(month); // Ensure this returns 1-based index (Jan = 1)
      const startDate = new Date(year, monthNumber - 1, 1);
      const endDate = new Date(year, monthNumber, 0, 23, 59, 59, 999);
      whereCondition.application_date = Between(startDate, endDate);

    } else if (year) {
      // Filter by year
      const startDate = new Date(year, 0, 1, 0, 0, 0, 0);
      const endDate = new Date(year, 11, 31, 23, 59, 59, 999);
      whereCondition.application_date = Between(startDate, endDate);
    }

    return Object.keys(whereCondition).length === 0
      ? this.applicationRepository.count({ where: appliedBy ? { applied_by: whereCondition.applied_by } : {} })
      : this.applicationRepository.count({ where: whereCondition });
  }


  async getNewApplicationsCount(month?: string, year?: number, date?: string, company_id?: string, appliedBy?: string): Promise<any> {
    const whereCondition: any = { is_picked: 0 };
    if (company_id && Number(company_id) !== 101) {
      whereCondition.company_id = Number(company_id);
    }

    // Scope to the specific sales user who filed the application
    if (appliedBy) {
      if (typeof appliedBy === 'string' && appliedBy.includes(',')) {
        whereCondition.applied_by = In(appliedBy.split(',').map(Number));
      } else {
        whereCondition.applied_by = Number(appliedBy);
      }
    }

    // If specific date is provided, filter by that exact date
    if (date) {
      const selectedDate = new Date(date);
      const startOfDay = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate(), 0, 0, 0);
      const endOfDay = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate(), 23, 59, 59);

      whereCondition.application_date = Between(startOfDay, endOfDay);
    }
    // If only month and year are provided (no specific date)
    else if (month && year) {
      const monthNumber = this.getMonthNumber(month);
      const startDate = new Date(year, monthNumber - 1, 1); // Start of month
      const endDate = new Date(year, monthNumber, 0, 23, 59, 59); // End of month

      whereCondition.application_date = Between(startDate, endDate);
    }
    // If only year is provided
    else if (year) {
      const startDate = new Date(year, 0, 1);
      const endDate = new Date(year, 11, 31, 23, 59, 59);

      whereCondition.application_date = Between(startDate, endDate);
    }
    // Default to current month if no dates are provided
    else {
      const now = new Date();
      const startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
      const endDate = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
      whereCondition.application_date = Between(startDate, endDate);
    }

    return this.applicationRepository.count({
      where: whereCondition,
      order: { application_date: 'DESC' },
    });
  }

  async getNewApplicationsList(limit: number = 10, company_id?: string): Promise<any[]> {
    const whereCondition: any = { is_picked: 0 };
    if (company_id && Number(company_id) !== 101) {
      whereCondition.company_id = Number(company_id);
    }

    const applications = await this.applicationRepository.find({
      where: whereCondition,
      order: { application_date: 'DESC' },
      take: limit,
      relations: ['customer', 'company'],
    });

    return applications.map((app) => ({
      applicationId: app.id,
      applicationNo: app.application_no,
      customerName: app.customer?.name ?? 'Unknown',
      applicationDate: app.application_date,
      amount: app.amount,
      loanType: app.loan_type,
      provider: app.provider,
      companyId: app.company_id,
      companyName: app.company?.name ?? 'Financial Freedom',
    }));
  }

  async getNewApplicationNotificationFormat(id: number): Promise<any> {
    const app = await this.applicationRepository.findOne({
      where: { id },
      relations: ['customer'],
    });

    if (!app) return null;

    return {
      applicationId: app.id,
      applicationNo: app.application_no,
      customerName: app.customer?.name ?? 'Unknown',
      applicationDate: app.application_date,
      amount: app.amount,
      loanType: app.loan_type,
      provider: app.provider,
    };
  }

  async getApplicationById(id: number): Promise<Application> {
    const application = await this.applicationRepository.findOne({
      where: { id },
      relations: ['customer', 'customer.info', 'customer.customerDocuments', 'loanTracking'],
    });

    if (!application) {
      throw new NotFoundException(`Application with ID ${id} not found`);
    }
    if (application.customer?.customerDocuments) {
      const isScoped = Number(application.scoped_docs) === 1;
      application.customer.customerDocuments = application.customer.customerDocuments.filter(
        (doc) =>
          Number(doc.customer_application_id) === Number(id) ||
          (!isScoped && doc.customer_application_id == null),
      );
    }
    return application;
  }

  async getCustomerFullDetails(customerId: number, applicationId?: number): Promise<any> {
    const customer = await this.customerRepository.findOne({
      where: { id: customerId },
      relations: ['info', 'customerDocuments', 'applications'],
    });

    if (!customer) {
      throw new NotFoundException(`Customer with ID ${customerId} not found`);
    }

    if (applicationId && customer.customerDocuments) {
      const targetApp = customer.applications?.find(
        (app) => Number(app.id) === Number(applicationId),
      );
      const isScoped = targetApp ? Number(targetApp.scoped_docs) === 1 : true;
      customer.customerDocuments = customer.customerDocuments.filter(
        (doc) =>
          Number(doc.customer_application_id) === Number(applicationId) ||
          (!isScoped && doc.customer_application_id == null),
      );
    }

    return customer;
  }

  // Update an existing loan application
  async update(
    id: number,
    updateApplicationDto: UpdateApplicationDto,
  ): Promise<Application> {
    const application = await this.applicationRepository.findOne({
      where: { id },
      relations: [
        'customer',
        'customer.info',
      ],
    });

    if (!application) {
      throw new NotFoundException('Application not found');
    }

    Object.assign(application, updateApplicationDto);

    // Update customer-related data
    if (updateApplicationDto.applicationAmount) {
      application.amount = updateApplicationDto.applicationAmount;
    }
    if (updateApplicationDto.customerName) {
      application.customer.name = updateApplicationDto.customerName;
    }
    if (updateApplicationDto.customerEmail) {
      application.customer.email = updateApplicationDto.customerEmail;
    }
    if (updateApplicationDto.customerContact) {
      application.customer.contact = updateApplicationDto.customerContact;
    }

    // Update customer info (e.g, city)
    if (updateApplicationDto.customerLocation) {
      application.customer.info.city = updateApplicationDto.customerLocation;
    }
    if (updateApplicationDto.customerState) {
      application.customer.info.state = updateApplicationDto.customerState;
    }
    // Update customer info (e.g, provider)
    // if ( updateApplicationDto.customerLocation )
    // {
    //   application.provider = updateApplicationDto.provider;
    // }
    if (updateApplicationDto.provider) {
      application.provider = updateApplicationDto.provider;
    }
    // Save the updated customer entity (this is crucial)
    await this.customerRepository.save(application.customer);

    // Save the updated customer info entity (this is crucial)
    await this.customerInfoRepository.save(application.customer.info);

    return this.applicationRepository.save(application); // Save updated entity to the database
  }

  public async fetchAllCustomerDocuments(customerId: number): Promise<any> {
    try {
      const documentUrl = `https://web.f2fintech.in/api/v1/get-customer-documents/${customerId}`;
      const documentResponse = await firstValueFrom(
        this.httpService.get(documentUrl),
      );

      return documentResponse.data.data;
    } catch (error) {
      console.error(
        `Error fetching customer document for ID ${customerId}:`,
        error.message,
      );

      return null;
    }
  }

  public async fetchCustomerDocument(customerId: number): Promise<any> {
    try {
      const documentUrl = `https://web.f2fintech.in/api/v1/get-customer-document/${customerId}`;
      const documentResponse = await firstValueFrom(
        this.httpService.get(documentUrl),
      );
      return documentResponse.data.data;
    } catch (error) {
      console.error(
        `Error fetching customer document for ID ${customerId}:`,
        error.message,
      );
      return null;
    }
  }

  async remove(applicationId: number): Promise<void> {
    try {
      // First check if the application exists
      const application = await this.applicationRepository.findOne({
        where: { id: applicationId }
      });

      if (!application) {
        throw new NotFoundException(`Application with ID ${applicationId} not found`);
      }
      // Find the loan tracking record
      const loanTracking = await this.loanTrackingRepository.findOne({
        where: { customer_application_id: applicationId }
      });

      // Delete loan tracking first (if it exists) to avoid foreign key constraint issues
      if (loanTracking) {
        await this.loanTrackingRepository.remove(loanTracking);
      }
      // Then delete the application
      await this.applicationRepository.remove(application);

    } catch (error) {
      console.error(`Error deleting application ${applicationId}:`, error);
      throw error; // Let the controller handle the error response
    }
  }

  async verifyDocumentDeletePermission(userId?: number, tokenRole?: string): Promise<boolean> {
    const allowedRoles = new Set(['admin', 'super admin', 'operations']);
    if (userId && Number.isFinite(userId)) {
      const user = await this.userRepository.findOne({ where: { id: userId } });
      if (!user) return false;
      const status = String(user.status || '').trim().toLowerCase();
      if (status && status !== 'active') return false;
      const dbRole = String(user.role || '').trim().toLowerCase();
      return allowedRoles.has(dbRole);
    }
    const role = String(tokenRole || '').trim().toLowerCase();
    return allowedRoles.has(role);
  }

  async deleteCustomerDocument(documentId: number): Promise<void> {
    const doc = await this.customerDocumentRepository.findOne({
      where: { id: documentId },
    });
    if (!doc) {
      throw new NotFoundException(`Document with ID ${documentId} not found`);
    }
    await this.customerDocumentRepository.remove(doc);
  }

  private buildIstMonthDayCodes(daysBefore = 7, daysAfter = 30): number[] {
    const IST_OFFSET_MS = 330 * 60 * 1000;
    const nowIst = new Date(Date.now() + IST_OFFSET_MS);
    const istYear = nowIst.getUTCFullYear();
    const istMonth = nowIst.getUTCMonth(); // 0-indexed
    const istDay = nowIst.getUTCDate();

    const codes = new Set<number>();

    // Window [-daysBefore, +daysAfter] around today in IST
    for (let offset = -daysBefore; offset <= daysAfter; offset++) {
      const d = new Date(Date.UTC(istYear, istMonth, istDay + offset));
      codes.add((d.getUTCMonth() + 1) * 100 + d.getUTCDate());
    }

    // All days of current IST month for the "This Month" tab
    const daysInMonth = new Date(Date.UTC(istYear, istMonth + 1, 0)).getUTCDate();
    for (let day = 1; day <= daysInMonth; day++) {
      codes.add((istMonth + 1) * 100 + day);
    }

    // Include Feb 29 whenever Feb 28 is in the window
    if (codes.has(228)) {
      codes.add(229);
    }

    return Array.from(codes);
  }

  async getCustomerBirthdaysByAppliedBy(
    appliedBy: number,
    windowOnly = true,
  ): Promise<
    Array<{
      customerId: number;
      name: string;
      email: string;
      contact: string;
      dob: string;
      companyId: number | null;
      applicationCount: number;
      lastApplicationDate: Date | null;
    }>
  > {
    const qb = this.customerRepository
      .createQueryBuilder('c')
      .innerJoin(Application, 'a', 'a.customer_id = c.id')
      .select('c.id', 'customerId')
      .addSelect('c.name', 'name')
      .addSelect('c.email', 'email')
      .addSelect('c.contact', 'contact')
      .addSelect("DATE_FORMAT(c.dob, '%Y-%m-%d')", 'dob')
      .addSelect('MAX(a.company_id)', 'companyId')
      .addSelect('COUNT(a.id)', 'applicationCount')
      .addSelect('MAX(a.application_date)', 'lastApplicationDate')
      .where('a.applied_by = :appliedBy', { appliedBy })
      .andWhere('c.dob IS NOT NULL');

    if (windowOnly) {
      const monthDayCodes = this.buildIstMonthDayCodes(7, 30);
      qb.andWhere('(MONTH(c.dob) * 100 + DAY(c.dob)) IN (:...monthDayCodes)', {
        monthDayCodes,
      });
    }

    const rows = await qb
      .groupBy('c.id')
      .addGroupBy('c.name')
      .addGroupBy('c.email')
      .addGroupBy('c.contact')
      .addGroupBy('c.dob')
      .getRawMany();

    return rows.map((r) => ({
      customerId: Number(r.customerId),
      name: r.name || '',
      email: r.email || '',
      contact: r.contact || '',
      dob: r.dob,
      companyId: r.companyId != null ? Number(r.companyId) : null,
      applicationCount: Number(r.applicationCount || 0),
      lastApplicationDate: r.lastApplicationDate ? new Date(r.lastApplicationDate) : null,
    }));
  }

  /**
   * Lightweight existence check for active tickets (not disbursed/rejected)
   * or unpicked applications (is_picked = 0), matching findAllTickets and getApplicationData filters.
   */
  async hasActiveApplications(
    companyId?: string,
    aggregatorMemberId?: string,
  ): Promise<boolean> {
    const parsedCompanyId = companyId && !isNaN(Number(companyId)) ? Number(companyId) : null;

    const ticketQb = this.ticketRepository
      .createQueryBuilder('ticket')
      .select('1')
      .where("(ticket.status IS NULL OR LOWER(TRIM(ticket.status)) NOT IN ('disbursed', 'rejected'))")
      .limit(1);

    if (parsedCompanyId && parsedCompanyId !== 101) {
      ticketQb.andWhere('ticket.companyId = :companyId', { companyId: parsedCompanyId });
    }
    if (aggregatorMemberId) {
      ticketQb
        .innerJoin('ticket.application', 'application')
        .andWhere('application.aggregator_member_id = :aggregatorMemberId', { aggregatorMemberId });
    }

    const activeTicket = await ticketQb.getRawOne();
    if (activeTicket) {
      return true;
    }

    const appQb = this.applicationRepository
      .createQueryBuilder('application')
      .select('1')
      .where('application.is_picked = :isPicked', { isPicked: 0 })
      .limit(1);

    if (parsedCompanyId && parsedCompanyId !== 101) {
      appQb.andWhere('application.company_id = :companyId', { companyId: parsedCompanyId });
    }
    if (aggregatorMemberId) {
      appQb.andWhere('application.aggregator_member_id = :aggregatorMemberId', { aggregatorMemberId });
    }

    const unpickedApp = await appQb.getRawOne();
    return Boolean(unpickedApp);
  }
}
