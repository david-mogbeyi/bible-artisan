import { Module } from '@nestjs/common';
import { BibleContentModule } from '../modules/bible-content/bible-content.module';
import { AboutController } from './about.controller';

@Module({ imports: [BibleContentModule], controllers: [AboutController] })
export class AboutModule {}
