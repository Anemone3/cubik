import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';

import { asc } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';

import type { Database } from '../../db/database';
import { users } from '../../db/schema';
import { IdentityService } from '../identity/identity.service';
import { RootLinkStore } from './root-link.store';
import type { ConfigureCubicle, SetupState } from './setup.schema';

@Injectable()
export class SetupService {
  constructor(
    @InjectDrizzle() private readonly database: Database,
    private readonly identityService: IdentityService,
    private readonly rootLink: RootLinkStore,
  ) {}

  /**
   * Nothing is stored for the state itself: a cubicle is configured when it has
   * an owner, and a machine is a member when it holds a link to a Root, so the
   * answer cannot drift from the data it describes.
   */
  getState(): SetupState {
    const link = this.rootLink.get();

    if (link) {
      return {
        configuration: 'ready',
        role: 'member',
        cubicleName: link.cubicleName,
        ownerName: null,
      };
    }

    const owner = this.findOwner();

    return {
      configuration: owner ? 'ready' : 'pending',
      role: owner ? 'root' : null,
      cubicleName: this.identityService.getIdentity().name,
      ownerName: owner?.displayName ?? null,
    };
  }

  /** `null` until the cubicle is configured, and always on a member. */
  getOwnerId(): string | null {
    return this.rootLink.get() ? null : (this.findOwner()?.id ?? null);
  }

  /**
   * Names the cubicle and creates its owner. Works once: until the owner can
   * authenticate, a second call could only be someone else taking the cubicle.
   */
  async configure(input: ConfigureCubicle): Promise<SetupState> {
    if (this.getState().configuration === 'ready') {
      throw new ConflictException('Cubicle is already configured');
    }

    await this.identityService.setName(input.cubicleName);

    this.database
      .insert(users)
      .values({
        id: randomUUID(),
        displayName: input.ownerName,
        createdAt: Date.now(),
      })
      .run();

    return this.getState();
  }

  /** The owner is the first user the cubicle ever had. */
  private findOwner() {
    return this.database
      .select()
      .from(users)
      .orderBy(asc(users.createdAt), asc(users.id))
      .limit(1)
      .get();
  }
}
