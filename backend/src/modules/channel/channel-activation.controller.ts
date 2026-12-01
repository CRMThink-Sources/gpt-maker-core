import { Body, Controller, Delete, Get, Param, ParseIntPipe, Put } from '@nestjs/common';
import {
  type AgentChannelOptions,
  type AgentChannelState,
  type AgentChannelStatusMap,
  attachChannelSchema,
} from '@gptmaker/contracts';
import { createZodDto } from 'nestjs-zod';
import { AppAuth, type AppSession, CurrentSession } from '../tenancy';
import { ChannelActivationService } from './channel-activation.service';

class AttachChannelDto extends createZodDto(attachChannelSchema) {}

/**
 * Canais abertos em que o agente atende (spec agent-channel-activation). Agente de outro tenant
 * responde 404; ligar e desligar exigem permissão de gerenciar.
 */
@Controller('app')
export class ChannelActivationController {
  constructor(private readonly channels: ChannelActivationService) {}

  /** Caminho próprio: `app/agents/:id` (AgentsController) leria `channel-status` como id. */
  @Get('agent-channels/status')
  @AppAuth()
  channelStatus(@CurrentSession() session: AppSession): Promise<AgentChannelStatusMap> {
    return this.channels.statusMap(session);
  }

  @Get('agents/:id/channel')
  @AppAuth()
  state(
    @CurrentSession() session: AppSession,
    @Param('id') id: string,
  ): Promise<AgentChannelState> {
    return this.channels.state(session, id);
  }

  @Get('agents/:id/channel/options')
  @AppAuth()
  options(
    @CurrentSession() session: AppSession,
    @Param('id') id: string,
  ): Promise<AgentChannelOptions> {
    return this.channels.options(session, id);
  }

  @Put('agents/:id/channel/:lineId')
  @AppAuth('manage')
  attach(
    @CurrentSession() session: AppSession,
    @Param('id') id: string,
    @Param('lineId', ParseIntPipe) lineId: number,
    @Body() body: AttachChannelDto,
  ): Promise<AgentChannelState> {
    return this.channels.attach(session, id, lineId, body.replace);
  }

  @Delete('agents/:id/channel/:lineId')
  @AppAuth('manage')
  detach(
    @CurrentSession() session: AppSession,
    @Param('id') id: string,
    @Param('lineId', ParseIntPipe) lineId: number,
  ): Promise<AgentChannelState> {
    return this.channels.detach(session, id, lineId);
  }
}
