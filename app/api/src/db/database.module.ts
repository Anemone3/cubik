import { Module } from '@nestjs/common';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/better-sqlite3';

@Module({
  imports: [
    DrizzleModule.forRoot({
      drizzle,
      connection: './local.db',
    }),
  ],
})
export class DatabaseModule {}
