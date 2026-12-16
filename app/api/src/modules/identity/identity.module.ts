import { Module } from '@nestjs/common';
import { IdentityService } from './identity.service';
import { InitializerModule } from '../../config/initializer/initializer.module';
import {
  RUNTIME_PATHS,
  type RuntimePaths,
} from '../../config/initializer/initializer.paths';

const identityProvider = {
  provide: IdentityService,
  inject: [RUNTIME_PATHS],
  useFactory: (paths: RuntimePaths) =>
    IdentityService.initialize(paths.identityPath),
};

@Module({
  imports: [InitializerModule],
  providers: [identityProvider],
  exports: [IdentityService],
})
export class IdentityModule {}
