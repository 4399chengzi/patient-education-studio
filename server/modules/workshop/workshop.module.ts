import { Module } from '@nestjs/common';
import { WorkshopAccessController } from './workshop.access.controller';
import { WorkshopAccessService } from './workshop.access.service';
import { WorkshopAccountsService } from './workshop.accounts.service';
import { WorkshopAdminController } from './workshop.admin.controller';
import { WorkshopAdminConfigService } from './workshop.admin-config.service';
import { WorkshopAgentsService } from './workshop.agents.service';
import { WorkshopAutomationTasksService } from './workshop.automation';
import { WorkshopAuditService } from './workshop.audit.service';
import { WorkshopChatService } from './workshop.chat.service';
import { WorkshopController, WorkshopMediaController } from './workshop.controller';
import { WorkshopEditService } from './workshop.edit.service';
import { WorkshopFfmpegService } from './workshop.ffmpeg.service';
import { WorkshopFeishuAiService } from './workshop.feishu-ai.service';
import { WorkshopGeoController } from './workshop.geo.controller';
import { WorkshopGeoService } from './workshop.geo.service';
import { WorkshopKnowledgeBaseController } from './workshop.knowledge-base.controller';
import { WorkshopKnowledgeBaseService } from './workshop.knowledge-base.service';
import { WorkshopStep00UploadController } from './workshop.step00-upload.controller';
import { WorkshopStep00UploadService } from './workshop.step00-upload.service';
import { IntentRouterAgent } from './intent-router.agent';
import { MaterialComplianceAgent } from './material-compliance.agent';
import { PatientInsightAgent } from './patient-insight.agent';
import { PublicArticleService } from './public-article.service';
import { WorkshopLibraryService } from './workshop.library.service';
import { WorkshopMaterialsService } from './workshop.materials.service';
import { WorkshopMaterialReviewService } from './workshop.material-review.service';
import { WorkshopMultimodalService } from './workshop.multimodal.service';
import { WorkshopMediaService } from './workshop.media.service';
import { WorkshopNotifyService } from './workshop.notify.service';
import { WorkshopPlansService } from './workshop.plans.service';
import { WorkshopPrecheckService } from './workshop.precheck.service';
import { WorkshopPreparationService } from './workshop.preparation.service';
import { WorkshopInternalMaterialsService } from './workshop.internal-materials.service';
import { WorkshopProductsService } from './workshop.products.service';
import { WorkshopProvidersService } from './workshop.providers.service';
import { WorkshopReviewService } from './workshop.review.service';
import { WorkshopReviewSheetService } from './workshop.review-sheet.service';
import { WorkshopSettingsService } from './workshop.settings.service';
import { WorkshopStore } from './workshop.store';
import { WorkshopTaskService } from './workshop.task.service';
import { WorkshopTranscribeService } from './workshop.transcribe.service';
import { WorkshopWorkflowService } from './workshop.workflow.service';

@Module({
  controllers: [
    WorkshopController,
    WorkshopMediaController,
    WorkshopAdminController,
    WorkshopAccessController,
    WorkshopGeoController,
    WorkshopKnowledgeBaseController,
    WorkshopStep00UploadController,
  ],
  providers: [
    WorkshopAccessService,
    WorkshopAccountsService,
    WorkshopAdminConfigService,
    WorkshopAuditService,
    WorkshopStore,
    WorkshopSettingsService,
    WorkshopMediaService,
    WorkshopFfmpegService,
    WorkshopFeishuAiService,
    WorkshopProvidersService,
    WorkshopGeoService,
    WorkshopProductsService,
    IntentRouterAgent,
    MaterialComplianceAgent,
    PatientInsightAgent,
    PublicArticleService,
    WorkshopTaskService,
    WorkshopAgentsService,
    WorkshopMaterialsService,
    WorkshopMultimodalService,
    WorkshopChatService,
    WorkshopWorkflowService,
    WorkshopEditService,
    WorkshopPlansService,
    WorkshopPrecheckService,
    WorkshopPreparationService,
    WorkshopInternalMaterialsService,
    WorkshopKnowledgeBaseService,
    WorkshopStep00UploadService,
    WorkshopReviewService,
    WorkshopMaterialReviewService,
    WorkshopReviewSheetService,
    WorkshopLibraryService,
    WorkshopNotifyService,
    WorkshopTranscribeService,
    WorkshopAutomationTasksService,
  ],
  exports: [WorkshopStore, WorkshopMediaService, WorkshopProvidersService],
})
export class WorkshopModule {}
