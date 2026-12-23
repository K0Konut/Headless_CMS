import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common'
import { LOCALES } from '@dashility/shared'
import { z } from 'zod'
import { SpaceAccessGuard, type SpaceRequest } from '../spaces/guards.js'
import { uuidOr404 } from '../uuid-or-404.pipe.js'
import { PublicApiService } from './public-api.service.js'

const querySchema = z.object({ locale: z.enum(LOCALES).default('fr') })
const origin = (req: SpaceRequest) => `${req.protocol}://${req.get('host')}`

/** Édition visuelle (V5, architecture « V5 : édition visuelle ») : le dashboard lit les
 *  brouillons d'un type avec la session, puis les transmet au site affiché dans son cadre. */
@Controller('spaces/:slug/visual')
@UseGuards(SpaceAccessGuard)
export class VisualController {
  constructor(private readonly api: PublicApiService) {}

  @Get(':type')
  list(@Req() req: SpaceRequest, @Param('type') type: string, @Query() query: unknown) {
    const { locale } = querySchema.parse(query)
    return this.api.visual(req.space, type, locale, origin(req))
  }

  @Get(':type/:id')
  one(
    @Req() req: SpaceRequest,
    @Param('type') type: string,
    @Param('id', uuidOr404) id: string,
    @Query() query: unknown,
  ) {
    const { locale } = querySchema.parse(query)
    return this.api.visual(req.space, type, locale, origin(req), id)
  }
}
