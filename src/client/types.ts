import type { components, operations } from './generated/api';
import type { OperationId } from './generated/routes';

export type { OperationId };
export type Schemas = components['schemas'];

export type Student = Schemas['Student'];
export type Profile = Schemas['Profile'];
export type Settings = Schemas['Settings'];
export type Home = Schemas['Home'];
export type Word = Schemas['Word'];
export type Term = Schemas['Term'];
export type Example = Schemas['Example'];
export type Lesson = Schemas['Lesson'];
export type Content = Schemas['Content'];
export type Draft = Schemas['Draft'];
export type Editor = Schemas['Editor'];
export type Dashboard = Schemas['Dashboard'];
export type Row = Schemas['Row'];
export type Invite = Schemas['Invite'];
export type TelegramStatus = Schemas['TelegramStatus'];
export type Session = Schemas['Session'];
export type Note = Schemas['Note'];
export type Group = Schemas['Group'];
export type GroupInput = Schemas['GroupInput'];
export type StudentStatus = Schemas['StudentStatus'];
export type Block = Schemas['Block'];
export type Task = Schemas['Task'];
export type Start = Schemas['Start'];
export type Practice = Schemas['Practice'];
export type Item = Schemas['Item'];
export type Option = Schemas['Option'];
export type Answer = Schemas['Answer'];
export type Result = Schemas['Result'];
export type Stats = Schemas['Stats'];
export type Day = Schemas['Day'];
export type Assignment = Schemas['Assignment'];
export type Submission = Schemas['Submission'];
export type Review = Schemas['Review'];
export type Payload = Schemas['Payload'];
export type Thread = Schemas['Thread'];
export type Message = Schemas['Message'];
export type Question = Schemas['Question'];
export type Context = Schemas['Context'];
export type ApiErrorBody = Schemas['Error'];
export type DeckItem = Schemas['DeckItem'];
export type DeckInput = Schemas['DeckInput'];
export type DeckSummary = Schemas['DeckSummary'];
export type Deck = Schemas['Deck'];
export type Recipients = Schemas['Recipients'];
export type PreviewRow = Schemas['PreviewRow'];
export type AssignPreview = Schemas['AssignPreview'];
export type AssignInput = Schemas['AssignInput'];
export type AssignedStudent = Schemas['AssignedStudent'];
export type DeckAssignment = Schemas['DeckAssignment'];
export type SyncResult = Schemas['SyncResult'];
export type LastTest = Schemas['LastTest'];
export type CardRow = Schemas['CardRow'];
export type Accuracy = Schemas['Accuracy'];
export type CardReport = Schemas['CardReport'];
export type AnswerLog = Schemas['AnswerLog'];
export type MiniTest = Schemas['MiniTest'];
export type StudentDeck = Schemas['StudentDeck'];
export type WorkKind = Schemas['WorkKind'];
export type Assign = Schemas['Assign'];
export type EventStatus = Schemas['EventStatus'];
export type Attendance = Schemas['Attendance'];
export type EventAttendee = Schemas['EventAttendee'];
export type Repeat = Schemas['Repeat'];
/** Not `Event`: that name belongs to the DOM. */
export type CalendarEvent = Schemas['Event'];
export type EventInput = Schemas['EventInput'];
export type EventUpdate = Schemas['EventUpdate'];
export type AttendanceInput = Schemas['AttendanceInput'];
export type Brief = Schemas['Brief'];
export type BriefWord = Schemas['BriefWord'];
export type AssignmentStatus = Schemas['AssignmentStatus'];
export type WorkInput = Schemas['WorkInput'];
export type WorkUpdate = Schemas['WorkUpdate'];
export type WorkStudent = Schemas['WorkStudent'];
export type Work = Schemas['Work'];
export type FileInput = Schemas['FileInput'];

type JsonOf<T> = T extends { content: { 'application/json': infer B } } ? B : never;
type Op<K extends OperationId> = operations[K];

export type RequestBody<K extends OperationId> = JsonOf<NonNullable<Op<K>['requestBody']>>;
export type ResponseBody<K extends OperationId> = JsonOf<Op<K>['responses'][200]>;
export type PathParams<K extends OperationId> = NonNullable<Op<K>['parameters']['path']>;
export type QueryParams<K extends OperationId> = NonNullable<Op<K>['parameters']['query']>;

/** Arguments of one contract operation. Header parameters are passed as dedicated fields. */
export interface CallArgs<K extends OperationId> {
  path?: PathParams<K>;
  query?: QueryParams<K>;
  body?: RequestBody<K>;
  /** Idempotency-Key header. Generate one UUID per user action. */
  idempotencyKey?: string;
  /** X-Version header (teacher lesson editing). */
  version?: number;
}

/**
 * The single seam between UI and backend. Both the HTTP client and the
 * localStorage mock implement it, keyed by the OpenAPI operationId.
 */
export interface ApiTransport {
  call<K extends OperationId>(op: K, args?: CallArgs<K>): Promise<ResponseBody<K>>;
}
export type Currency = Schemas['Currency'];
export type PlanKind = Schemas['PlanKind'];
export type MissedPolicy = Schemas['MissedPolicy'];
export type Payer = Schemas['Payer'];
export type PayerInput = Schemas['PayerInput'];
export type PayerUpdate = Schemas['PayerUpdate'];
export type BillingPlan = Schemas['BillingPlan'];
export type PlanInput = Schemas['PlanInput'];
export type ChargeStatus = Schemas['ChargeStatus'];
export type Charge = Schemas['Charge'];
export type ChargeInput = Schemas['ChargeInput'];
export type Allocation = Schemas['Allocation'];
export type Payment = Schemas['Payment'];
export type PaymentInput = Schemas['PaymentInput'];
export type Package = Schemas['Package'];
export type PackageInput = Schemas['PackageInput'];
export type Claim = Schemas['Claim'];
export type ClaimResolve = Schemas['ClaimResolve'];
export type Balance = Schemas['Balance'];
export type Remindable = Schemas['Remindable'];
export type StudentBilling = Schemas['StudentBilling'];
export type BillingRow = Schemas['BillingRow'];
export type CurrencyTotal = Schemas['CurrencyTotal'];
export type BillingSummary = Schemas['BillingSummary'];
export type ReminderRules = Schemas['ReminderRules'];
export type ReminderBlock = Schemas['ReminderBlock'];
export type ReminderItem = Schemas['ReminderItem'];
export type ReminderPreview = Schemas['ReminderPreview'];
export type ReminderLogItem = Schemas['ReminderLogItem'];
export type ReminderTest = Schemas['ReminderTest'];
export type ReminderTestResult = Schemas['ReminderTestResult'];
export type ImportField = Schemas['ImportField'];
export type ImportInput = Schemas['ImportInput'];
export type ImportRow = Schemas['ImportRow'];
export type ImportPreview = Schemas['ImportPreview'];
export type ImportReport = Schemas['ImportReport'];
export type CsvExport = Schemas['CsvExport'];
export type ReminderRulesInput = Schemas['ReminderRulesInput'];
export type TeacherTask = Schemas['TeacherTask'];
export type MonthlyReceived = Schemas['MonthlyReceived'];
export type WorkspaceLayout = Schemas['Workspace'];
export type StudentRecipients = Schemas['StudentRecipients'];
export type Recipient = Schemas['Recipient'];
export type RecipientReason = Schemas['RecipientReason'];
export type MessageTemplate = Schemas['MessageTemplate'];
export type MessageTemplateInput = Schemas['MessageTemplateInput'];
export type ScheduledMessage = Schemas['ScheduledMessage'];
export type ScheduledMessageInput = Schemas['ScheduledMessageInput'];
export type MessagePreview = Schemas['MessagePreview'];
export type MessageRecipient = Schemas['MessageRecipient'];
export type MessageLogItem = Schemas['MessageLogItem'];
export type AutomationStatus = Schemas['AutomationStatus'];
export type AutomationSettings = Schemas['Automation'];
export type MonthlyReport = Schemas['MonthlyReport'];
export type MonthMetrics = Schemas['MonthMetrics'];
export type PlanId = Schemas['PlanId'];
export type PlanLimits = Schemas['PlanLimits'];
export type TeacherPlan = Schemas['TeacherPlan'];
export type PlatformConfig = Schemas['PlatformConfig'];
export type OwnerOverview = Schemas['OwnerOverview'];
export type OwnerTeacher = Schemas['OwnerTeacher'];
export type OwnerRequest = Schemas['OwnerRequest'];
export type AiDraft = Schemas['AiDraft'];
export type AiCard = Schemas['AiCard'];
export type LessonPack = Schemas['LessonPack'];
