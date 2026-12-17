import { HttpStatus, Injectable } from '@nestjs/common';

import { z } from 'zod';

import { JoinService } from '../setup/join.service';
import { remoteSpaceSchema, type Space } from './spaces.schema';
import { SpaceException } from './spaces.service';

/**
 * On a member: the Spaces of the Root it joined. They live on the Root, so
 * this only asks and passes the answer on. Nothing about them is kept here.
 */
@Injectable()
export class RootSpacesService {
  constructor(private readonly joinService: JoinService) {}

  /** Asks the Root each time: like the link itself, this is a live answer. */
  async list(): Promise<Space[]> {
    const response = await this.joinService.requestRoot('/spaces');
    const spaces = z.array(remoteSpaceSchema).safeParse(response.body);

    if (response.status !== HttpStatus.OK || !spaces.success) {
      throw new SpaceException(
        'root_answer_invalid',
        `The Root answered ${response.status} to /spaces`,
      );
    }

    return spaces.data;
  }
}
