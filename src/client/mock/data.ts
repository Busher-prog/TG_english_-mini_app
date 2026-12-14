/**
 * Synthetic demo content (docs/TECH_SPEC.md: only synthetic data, A2, 50 words, 5 lessons, 3 tasks).
 * Translations are Ukrainian: the demo student's native language.
 */

export interface SeedTerm {
  en: string;
  ipa: string;
  pos: string;
  translation: string;
  example: string;
  exampleTranslation: string;
  accepted?: string[];
}

export interface SeedLesson {
  /** Days before "now" when the lesson took place. */
  daysAgo: number;
  title: string;
  topic: string;
  blocks: { kind: 'summary' | 'takeaways' | 'grammar' | 'mistakes' | 'link'; text: string; url?: string }[];
  terms: SeedTerm[];
  homework?: { title: string; description: string; dueInDays: number };
}

export const SEED_LESSONS: SeedLesson[] = [
  {
    daysAgo: 29,
    title: 'My Daily Routine',
    topic: 'Daily routine',
    blocks: [
      {
        kind: 'summary',
        text: 'We talked about what we do every day and practised the Present Simple. You described your morning and your school day.',
      },
      {
        kind: 'takeaways',
        text: '- Use the Present Simple for habits and routines.\n- With he / she / it add **-s** or **-es**: she wakes up, he brushes.\n- Adverbs of frequency go before the main verb: I **usually** walk to school.',
      },
      {
        kind: 'grammar',
        text: 'Present Simple\n\n| Subject | Verb | Example |\n|---|---|---|\n| I / you / we / they | work | I work every day. |\n| he / she / it | works | She works every day. |\n\nQuestions: **Do** you get up early? **Does** she get up early?\nNegatives: I **don’t** like coffee. He **doesn’t** like coffee.',
      },
      {
        kind: 'mistakes',
        text: '❌ She go to school every day.\n✅ She goes to school every day.\nWith he / she / it the verb takes -s.\n\n❌ I go always to bed at ten.\n✅ I always go to bed at ten.\nAdverbs of frequency go before the main verb.',
      },
      { kind: 'link', text: 'Song: Daily routine (video)', url: 'https://www.youtube.com/results?search_query=daily+routine+song+for+kids' },
    ],
    terms: [
      { en: 'wake up', ipa: '/weɪk ʌp/', pos: 'phrasal verb', translation: 'прокидатися', example: 'I wake up at seven every day.', exampleTranslation: 'Я прокидаюся о сьомій щодня.' },
      { en: 'get dressed', ipa: '/ɡet drest/', pos: 'phrase', translation: 'одягатися', example: 'She gets dressed very quickly.', exampleTranslation: 'Вона дуже швидко одягається.' },
      { en: 'brush your teeth', ipa: '/brʌʃ jɔː tiːθ/', pos: 'phrase', translation: 'чистити зуби', example: 'He brushes his teeth twice a day.', exampleTranslation: 'Він чистить зуби двічі на день.', accepted: ['brush teeth'] },
      { en: 'have breakfast', ipa: '/hæv ˈbrekfəst/', pos: 'phrase', translation: 'снідати', example: 'We have breakfast at eight.', exampleTranslation: 'Ми снідаємо о восьмій.' },
      { en: 'usually', ipa: '/ˈjuːʒuəli/', pos: 'adverb', translation: 'зазвичай', example: 'I usually walk to school.', exampleTranslation: 'Я зазвичай ходжу до школи пішки.' },
      { en: 'always', ipa: '/ˈɔːlweɪz/', pos: 'adverb', translation: 'завжди', example: 'She always does her homework.', exampleTranslation: 'Вона завжди робить домашнє завдання.' },
      { en: 'never', ipa: '/ˈnevə/', pos: 'adverb', translation: 'ніколи', example: 'He never eats meat.', exampleTranslation: 'Він ніколи не їсть м’яса.' },
      { en: 'schedule', ipa: '/ˈʃedjuːl/', pos: 'noun', translation: 'розклад', example: 'My schedule is very busy this week.', exampleTranslation: 'Цього тижня мій розклад дуже насичений.' },
      { en: 'go to bed', ipa: '/ɡəʊ tə bed/', pos: 'phrase', translation: 'лягати спати', example: 'I go to bed at ten.', exampleTranslation: 'Я лягаю спати о десятій.' },
      { en: 'homework', ipa: '/ˈhəʊmwɜːk/', pos: 'noun', translation: 'домашнє завдання', example: 'I do my homework after school.', exampleTranslation: 'Я роблю домашнє завдання після школи.' },
    ],
    homework: {
      title: 'Describe your daily routine',
      description: 'Write 6–8 sentences about your typical day. Use always, usually and never at least once.',
      dueInDays: 5,
    },
  },
  {
    daysAgo: 22,
    title: 'Food & Cooking',
    topic: 'Food',
    blocks: [
      { kind: 'summary', text: 'We talked about food, recipes and cooking. You learned the difference between countable and uncountable nouns.' },
      {
        kind: 'takeaways',
        text: '- Countable nouns have a plural: an egg → eggs.\n- Uncountable nouns have no plural: flour, sugar, water.\n- **How many** for countable, **how much** for uncountable.',
      },
      {
        kind: 'grammar',
        text: 'Countable and uncountable nouns\n\n| | Countable | Uncountable |\n|---|---|---|\n| Question | How many eggs? | How much flour? |\n| Some | some apples | some milk |\n| Few / little | a few apples | a little milk |',
      },
      {
        kind: 'mistakes',
        text: '❌ How many sugar do you need?\n✅ How much sugar do you need?\nSugar is uncountable.\n\n❌ I bought two breads.\n✅ I bought two loaves of bread.',
      },
    ],
    terms: [
      { en: 'ingredient', ipa: '/ɪnˈɡriːdiənt/', pos: 'noun', translation: 'інгредієнт', example: 'Flour is the main ingredient.', exampleTranslation: 'Борошно — основний інгредієнт.' },
      { en: 'recipe', ipa: '/ˈresəpi/', pos: 'noun', translation: 'рецепт', example: 'This is my grandma’s recipe.', exampleTranslation: 'Це рецепт моєї бабусі.' },
      { en: 'boil', ipa: '/bɔɪl/', pos: 'verb', translation: 'варити, кип’ятити', example: 'Boil the water first.', exampleTranslation: 'Спочатку закип’яти воду.' },
      { en: 'fry', ipa: '/fraɪ/', pos: 'verb', translation: 'смажити', example: 'She fries eggs for breakfast.', exampleTranslation: 'Вона смажить яйця на сніданок.' },
      { en: 'delicious', ipa: '/dɪˈlɪʃəs/', pos: 'adjective', translation: 'смачний', example: 'The soup is delicious!', exampleTranslation: 'Суп дуже смачний!' },
      { en: 'a slice of', ipa: '/ə slaɪs əv/', pos: 'phrase', translation: 'шматочок', example: 'Can I have a slice of pizza?', exampleTranslation: 'Можна мені шматочок піци?' },
      { en: 'flour', ipa: '/ˈflaʊə/', pos: 'noun', translation: 'борошно', example: 'We need some flour for the cake.', exampleTranslation: 'Для торта нам потрібно трохи борошна.' },
      { en: 'vegetables', ipa: '/ˈvedʒtəblz/', pos: 'noun', translation: 'овочі', example: 'You should eat more vegetables.', exampleTranslation: 'Тобі варто їсти більше овочів.' },
      { en: 'how much', ipa: '/haʊ mʌtʃ/', pos: 'phrase', translation: 'скільки (незлічуване)', example: 'How much sugar do you need?', exampleTranslation: 'Скільки цукру тобі потрібно?' },
      { en: 'how many', ipa: '/haʊ ˈmeni/', pos: 'phrase', translation: 'скільки (злічуване)', example: 'How many eggs do we have?', exampleTranslation: 'Скільки в нас яєць?' },
    ],
  },
  {
    daysAgo: 15,
    title: 'Travelling & Airports',
    topic: 'Travel',
    blocks: [
      { kind: 'summary', text: 'We role-played a check-in at the airport and talked about your last trip using the Past Simple.' },
      {
        kind: 'takeaways',
        text: '- Past Simple is for finished actions at a definite time: yesterday, last year, two days ago.\n- Regular verbs add **-ed**: arrive → arrived.\n- Irregular verbs must be learned: go → **went**, buy → **bought**.',
      },
      {
        kind: 'grammar',
        text: 'Past Simple\n\n| | Regular | Irregular |\n|---|---|---|\n| + | I arrived. | I went. |\n| − | I didn’t arrive. | I didn’t go. |\n| ? | Did you arrive? | Did you go? |\n\nAfter **didn’t** and **did** use the base form: Did you **go**? (not went)',
      },
      {
        kind: 'mistakes',
        text: '❌ I have been to London yesterday.\n✅ I went to London yesterday.\nWith "yesterday" use the Past Simple.\n\n❌ Did you went to the airport?\n✅ Did you go to the airport?',
      },
      { kind: 'link', text: 'At the airport: listening practice', url: 'https://learnenglish.britishcouncil.org/' },
    ],
    terms: [
      { en: 'luggage', ipa: '/ˈlʌɡɪdʒ/', pos: 'noun', translation: 'багаж', example: 'My luggage was very heavy.', exampleTranslation: 'Мій багаж був дуже важкий.', accepted: ['baggage'] },
      { en: 'boarding pass', ipa: '/ˈbɔːdɪŋ pɑːs/', pos: 'noun', translation: 'посадковий талон', example: 'Show your boarding pass, please.', exampleTranslation: 'Покажіть, будь ласка, посадковий талон.' },
      { en: 'check in', ipa: '/tʃek ɪn/', pos: 'phrasal verb', translation: 'зареєструватися', example: 'We checked in two hours before the flight.', exampleTranslation: 'Ми зареєструвалися за дві години до рейсу.' },
      { en: 'departure', ipa: '/dɪˈpɑːtʃə/', pos: 'noun', translation: 'виліт, відправлення', example: 'The departure is at 6 pm.', exampleTranslation: 'Виліт о 18:00.' },
      { en: 'arrive', ipa: '/əˈraɪv/', pos: 'verb', translation: 'прибувати', example: 'We arrived in London at night.', exampleTranslation: 'Ми прибули до Лондона вночі.' },
      { en: 'passport', ipa: '/ˈpɑːspɔːt/', pos: 'noun', translation: 'паспорт', example: 'Don’t forget your passport!', exampleTranslation: 'Не забудь паспорт!' },
      { en: 'delay', ipa: '/dɪˈleɪ/', pos: 'noun', translation: 'затримка', example: 'There was a two-hour delay.', exampleTranslation: 'Була затримка на дві години.' },
      { en: 'abroad', ipa: '/əˈbrɔːd/', pos: 'adverb', translation: 'за кордоном, за кордон', example: 'Last summer we travelled abroad.', exampleTranslation: 'Минулого літа ми подорожували за кордон.' },
      { en: 'went', ipa: '/went/', pos: 'verb (past of go)', translation: 'пішов, поїхав', example: 'I went to Paris last year.', exampleTranslation: 'Минулого року я поїхав до Парижа.' },
      { en: 'souvenir', ipa: '/ˌsuːvəˈnɪə/', pos: 'noun', translation: 'сувенір', example: 'She bought a souvenir for her mum.', exampleTranslation: 'Вона купила сувенір для мами.' },
    ],
    homework: {
      title: 'My last trip',
      description: 'Write 8 sentences about your last trip in the Past Simple. Use at least 5 words from the lesson.',
      dueInDays: 12,
    },
  },
  {
    daysAgo: 8,
    title: 'Sports & Health',
    topic: 'Sports',
    blocks: [
      { kind: 'summary', text: 'We talked about sports, training and a healthy lifestyle and compared athletes and teams.' },
      {
        kind: 'takeaways',
        text: '- Short adjectives: add **-er** + than: fast → faster than.\n- Long adjectives: **more** + adjective + than: more interesting than.\n- Irregular: good → **better**, bad → **worse**.',
      },
      {
        kind: 'grammar',
        text: 'Comparatives\n\n| Adjective | Comparative |\n|---|---|\n| strong | stronger |\n| big | bigger |\n| healthy | healthier |\n| popular | more popular |\n| good | better |',
      },
      {
        kind: 'mistakes',
        text: '❌ He is more strong than me.\n✅ He is stronger than me.\n\n❌ This team is gooder.\n✅ This team is better.',
      },
    ],
    terms: [
      { en: 'healthy', ipa: '/ˈhelθi/', pos: 'adjective', translation: 'здоровий, корисний', example: 'Fruit is healthy.', exampleTranslation: 'Фрукти корисні.' },
      { en: 'stronger', ipa: '/ˈstrɒŋɡə/', pos: 'adjective', translation: 'сильніший', example: 'He is stronger than his brother.', exampleTranslation: 'Він сильніший за свого брата.' },
      { en: 'faster', ipa: '/ˈfɑːstə/', pos: 'adjective', translation: 'швидший', example: 'A cheetah is faster than a horse.', exampleTranslation: 'Гепард швидший за коня.' },
      { en: 'better', ipa: '/ˈbetə/', pos: 'adjective', translation: 'кращий', example: 'This team is better than ours.', exampleTranslation: 'Ця команда краща за нашу.' },
      { en: 'competition', ipa: '/ˌkɒmpəˈtɪʃn/', pos: 'noun', translation: 'змагання', example: 'We won the competition!', exampleTranslation: 'Ми виграли змагання!' },
      { en: 'coach', ipa: '/kəʊtʃ/', pos: 'noun', translation: 'тренер', example: 'Our coach is very strict.', exampleTranslation: 'Наш тренер дуже суворий.' },
      { en: 'exercise', ipa: '/ˈeksəsaɪz/', pos: 'verb', translation: 'займатися спортом', example: 'I exercise three times a week.', exampleTranslation: 'Я займаюся спортом тричі на тиждень.' },
      { en: 'score a goal', ipa: '/skɔːr ə ɡəʊl/', pos: 'phrase', translation: 'забити гол', example: 'Max scored a goal yesterday.', exampleTranslation: 'Учора Макс забив гол.' },
      { en: 'tired', ipa: '/ˈtaɪəd/', pos: 'adjective', translation: 'втомлений', example: 'I’m tired after training.', exampleTranslation: 'Я втомлений після тренування.' },
      { en: 'than', ipa: '/ðæn/', pos: 'conjunction', translation: 'ніж, за', example: 'Tea is cheaper than coffee.', exampleTranslation: 'Чай дешевший за каву.' },
    ],
  },
  {
    daysAgo: 2,
    title: 'Goals & Achievements',
    topic: 'Personal goals',
    blocks: [
      { kind: 'summary', text: 'We talked about goals and life experience and learned the Present Perfect with already, yet and recently.' },
      {
        kind: 'takeaways',
        text: '- Present Perfect = have / has + 3rd form: I **have finished**.\n- **already** in positive sentences, **yet** in questions and negatives.\n- With a finished time (yesterday, last year) use the Past Simple, not the Present Perfect.',
      },
      {
        kind: 'grammar',
        text: 'Present Perfect vs Past Simple\n\n| Present Perfect | Past Simple |\n|---|---|\n| I have been to London. | I went to London in 2024. |\n| She has already eaten. | She ate an hour ago. |\n| Have you finished yet? | Did you finish yesterday? |',
      },
      {
        kind: 'mistakes',
        text: '❌ I have been to London yesterday.\n✅ I went to London yesterday.\n\n❌ I didn’t finish my homework yet.\n✅ I haven’t finished my homework yet.\n\n❌ She has went home.\n✅ She has gone home.\nUse the 3rd form after have / has.',
      },
    ],
    terms: [
      { en: 'achieve', ipa: '/əˈtʃiːv/', pos: 'verb', translation: 'досягати', example: 'She worked hard to achieve her goals.', exampleTranslation: 'Вона наполегливо працювала, щоб досягти своїх цілей.' },
      { en: 'improve', ipa: '/ɪmˈpruːv/', pos: 'verb', translation: 'покращувати', example: 'I want to improve my English.', exampleTranslation: 'Я хочу покращити свою англійську.' },
      { en: 'discover', ipa: '/dɪˈskʌvə/', pos: 'verb', translation: 'відкривати, виявляти', example: 'Scientists have discovered a new planet.', exampleTranslation: 'Учені відкрили нову планету.' },
      { en: 'experience', ipa: '/ɪkˈspɪəriəns/', pos: 'noun', translation: 'досвід', example: 'Travelling is a great experience.', exampleTranslation: 'Подорожі — це чудовий досвід.' },
      { en: 'already', ipa: '/ɔːlˈredi/', pos: 'adverb', translation: 'вже', example: 'I have already finished my homework.', exampleTranslation: 'Я вже закінчив домашнє завдання.' },
      { en: 'yet', ipa: '/jet/', pos: 'adverb', translation: 'ще, вже (у питаннях)', example: 'Have you eaten yet?', exampleTranslation: 'Ти вже поїв?' },
      { en: 'recently', ipa: '/ˈriːsntli/', pos: 'adverb', translation: 'нещодавно', example: 'I have recently started playing chess.', exampleTranslation: 'Нещодавно я почав грати в шахи.' },
      { en: 'look forward to', ipa: '/lʊk ˈfɔːwəd tə/', pos: 'phrasal verb', translation: 'з нетерпінням чекати', example: 'I look forward to the holidays.', exampleTranslation: 'Я з нетерпінням чекаю канікул.' },
      { en: 'take care of', ipa: '/teɪk keər əv/', pos: 'phrase', translation: 'піклуватися про', example: 'I take care of my dog.', exampleTranslation: 'Я піклуюся про свого собаку.' },
      { en: 'reach', ipa: '/riːtʃ/', pos: 'verb', translation: 'досягати (місця, рівня)', example: 'We reached the top of the mountain.', exampleTranslation: 'Ми досягли вершини гори.' },
    ],
    homework: {
      title: 'My achievements',
      description: 'Write 10 sentences about your life experience in the Present Perfect. Use already, yet and recently.',
      dueInDays: 5,
    },
  },
];

/**
 * Offline stand-in for POST /ai/term (no paid AI on stage 1).
 * Unknown words fall back to manual input, as the spec requires when AI is unavailable.
 */
export const GLOSSARY: Record<string, { ipa: string; pos: string; uk: string; ru: string; example: string; uk_ex: string; ru_ex: string }> = {
  achieve: { ipa: '/əˈtʃiːv/', pos: 'verb', uk: 'досягати', ru: 'достигать', example: 'She achieved her goal.', uk_ex: 'Вона досягла своєї мети.', ru_ex: 'Она достигла своей цели.' },
  improve: { ipa: '/ɪmˈpruːv/', pos: 'verb', uk: 'покращувати', ru: 'улучшать', example: 'I want to improve my English.', uk_ex: 'Я хочу покращити свою англійську.', ru_ex: 'Я хочу улучшить свой английский.' },
  discover: { ipa: '/dɪˈskʌvə/', pos: 'verb', uk: 'відкривати, виявляти', ru: 'открывать, обнаруживать', example: 'We discovered a small cave.', uk_ex: 'Ми знайшли маленьку печеру.', ru_ex: 'Мы обнаружили маленькую пещеру.' },
  experience: { ipa: '/ɪkˈspɪəriəns/', pos: 'noun', uk: 'досвід, враження', ru: 'опыт, впечатление', example: 'It was a great experience.', uk_ex: 'Це був чудовий досвід.', ru_ex: 'Это был отличный опыт.' },
  'look forward to': { ipa: '/lʊk ˈfɔːwəd tə/', pos: 'phrase', uk: 'з нетерпінням чекати', ru: 'с нетерпением ждать', example: 'I look forward to the holidays.', uk_ex: 'Я з нетерпінням чекаю канікул.', ru_ex: 'Я с нетерпением жду каникул.' },
  'take care of': { ipa: '/teɪk keər əv/', pos: 'phrase', uk: 'піклуватися про', ru: 'заботиться о', example: 'I take care of my little brother.', uk_ex: 'Я піклуюся про молодшого брата.', ru_ex: 'Я забочусь о младшем брате.' },
  already: { ipa: '/ɔːlˈredi/', pos: 'adverb', uk: 'вже', ru: 'уже', example: 'I have already finished.', uk_ex: 'Я вже закінчив.', ru_ex: 'Я уже закончил.' },
  yet: { ipa: '/jet/', pos: 'adverb', uk: 'ще (не); вже (у питаннях)', ru: 'ещё (не); уже (в вопросах)', example: 'Have you eaten yet?', uk_ex: 'Ти вже поїв?', ru_ex: 'Ты уже поел?' },
  recently: { ipa: '/ˈriːsntli/', pos: 'adverb', uk: 'нещодавно', ru: 'недавно', example: 'I have recently moved.', uk_ex: 'Я нещодавно переїхав.', ru_ex: 'Я недавно переехал.' },
  abroad: { ipa: '/əˈbrɔːd/', pos: 'adverb', uk: 'за кордоном', ru: 'за границей', example: 'Have you ever been abroad?', uk_ex: 'Ти колись був за кордоном?', ru_ex: 'Ты когда-нибудь был за границей?' },
  reach: { ipa: '/riːtʃ/', pos: 'verb', uk: 'досягати, діставатися', ru: 'достигать, добираться', example: 'We reached the top.', uk_ex: 'Ми дісталися вершини.', ru_ex: 'Мы добрались до вершины.' },
  adventure: { ipa: '/ədˈventʃə/', pos: 'noun', uk: 'пригода', ru: 'приключение', example: 'Our trip was a real adventure.', uk_ex: 'Наша подорож була справжньою пригодою.', ru_ex: 'Наша поездка была настоящим приключением.' },
  brave: { ipa: '/breɪv/', pos: 'adjective', uk: 'хоробрий', ru: 'храбрый', example: 'The firefighter was very brave.', uk_ex: 'Пожежник був дуже хоробрий.', ru_ex: 'Пожарный был очень храбрым.' },
  borrow: { ipa: '/ˈbɒrəʊ/', pos: 'verb', uk: 'позичати (у когось)', ru: 'брать взаймы', example: 'Can I borrow your pen?', uk_ex: 'Можна позичити твою ручку?', ru_ex: 'Можно одолжить твою ручку?' },
  century: { ipa: '/ˈsentʃəri/', pos: 'noun', uk: 'століття', ru: 'век', example: 'This castle is five centuries old.', uk_ex: 'Цьому замку п’ять століть.', ru_ex: 'Этому замку пять веков.' },
  choose: { ipa: '/tʃuːz/', pos: 'verb', uk: 'обирати', ru: 'выбирать', example: 'You can choose any book.', uk_ex: 'Ти можеш обрати будь-яку книжку.', ru_ex: 'Ты можешь выбрать любую книгу.' },
  curious: { ipa: '/ˈkjʊəriəs/', pos: 'adjective', uk: 'допитливий', ru: 'любопытный', example: 'Cats are very curious animals.', uk_ex: 'Коти дуже допитливі тварини.', ru_ex: 'Кошки очень любопытные животные.' },
  decide: { ipa: '/dɪˈsaɪd/', pos: 'verb', uk: 'вирішувати', ru: 'решать', example: 'We decided to stay at home.', uk_ex: 'Ми вирішили залишитися вдома.', ru_ex: 'Мы решили остаться дома.' },
  dream: { ipa: '/driːm/', pos: 'noun', uk: 'мрія', ru: 'мечта', example: 'My dream is to visit Japan.', uk_ex: 'Моя мрія — побувати в Японії.', ru_ex: 'Моя мечта — побывать в Японии.' },
  enjoy: { ipa: '/ɪnˈdʒɔɪ/', pos: 'verb', uk: 'насолоджуватися, любити', ru: 'наслаждаться, любить', example: 'I enjoy reading comics.', uk_ex: 'Я люблю читати комікси.', ru_ex: 'Я люблю читать комиксы.' },
  explain: { ipa: '/ɪkˈspleɪn/', pos: 'verb', uk: 'пояснювати', ru: 'объяснять', example: 'Can you explain this rule?', uk_ex: 'Можеш пояснити це правило?', ru_ex: 'Можешь объяснить это правило?' },
  famous: { ipa: '/ˈfeɪməs/', pos: 'adjective', uk: 'відомий', ru: 'известный', example: 'He is a famous football player.', uk_ex: 'Він відомий футболіст.', ru_ex: 'Он известный футболист.' },
  forget: { ipa: '/fəˈɡet/', pos: 'verb', uk: 'забувати', ru: 'забывать', example: 'Don’t forget your keys.', uk_ex: 'Не забудь ключі.', ru_ex: 'Не забудь ключи.' },
  friendly: { ipa: '/ˈfrendli/', pos: 'adjective', uk: 'дружній, привітний', ru: 'дружелюбный', example: 'Our new neighbours are very friendly.', uk_ex: 'Наші нові сусіди дуже привітні.', ru_ex: 'Наши новые соседи очень дружелюбные.' },
  goal: { ipa: '/ɡəʊl/', pos: 'noun', uk: 'мета, ціль; гол', ru: 'цель; гол', example: 'My goal is to speak English fluently.', uk_ex: 'Моя мета — вільно говорити англійською.', ru_ex: 'Моя цель — свободно говорить по-английски.' },
  helpful: { ipa: '/ˈhelpfl/', pos: 'adjective', uk: 'корисний', ru: 'полезный', example: 'Your advice was very helpful.', uk_ex: 'Твоя порада була дуже корисною.', ru_ex: 'Твой совет был очень полезным.' },
  invite: { ipa: '/ɪnˈvaɪt/', pos: 'verb', uk: 'запрошувати', ru: 'приглашать', example: 'I invited all my friends to the party.', uk_ex: 'Я запросив усіх друзів на вечірку.', ru_ex: 'Я пригласил всех друзей на вечеринку.' },
  journey: { ipa: '/ˈdʒɜːni/', pos: 'noun', uk: 'подорож', ru: 'путешествие', example: 'The journey took six hours.', uk_ex: 'Подорож тривала шість годин.', ru_ex: 'Путешествие заняло шесть часов.' },
  knowledge: { ipa: '/ˈnɒlɪdʒ/', pos: 'noun', uk: 'знання', ru: 'знания', example: 'Reading gives you knowledge.', uk_ex: 'Читання дає знання.', ru_ex: 'Чтение даёт знания.' },
  lazy: { ipa: '/ˈleɪzi/', pos: 'adjective', uk: 'лінивий', ru: 'ленивый', example: 'My cat is very lazy.', uk_ex: 'Мій кіт дуже лінивий.', ru_ex: 'Мой кот очень ленивый.' },
  mistake: { ipa: '/mɪˈsteɪk/', pos: 'noun', uk: 'помилка', ru: 'ошибка', example: 'Everybody makes mistakes.', uk_ex: 'Усі роблять помилки.', ru_ex: 'Все делают ошибки.' },
  neighbour: { ipa: '/ˈneɪbə/', pos: 'noun', uk: 'сусід', ru: 'сосед', example: 'Our neighbour has a big dog.', uk_ex: 'У нашого сусіда великий пес.', ru_ex: 'У нашего соседа большая собака.' },
  practice: { ipa: '/ˈpræktɪs/', pos: 'noun', uk: 'практика', ru: 'практика', example: 'Practice makes perfect.', uk_ex: 'Практика — запорука успіху.', ru_ex: 'Практика — путь к совершенству.' },
  prepare: { ipa: '/prɪˈpeə/', pos: 'verb', uk: 'готувати(ся)', ru: 'готовить(ся)', example: 'I need to prepare for the test.', uk_ex: 'Мені треба підготуватися до тесту.', ru_ex: 'Мне нужно подготовиться к тесту.' },
  promise: { ipa: '/ˈprɒmɪs/', pos: 'verb', uk: 'обіцяти', ru: 'обещать', example: 'I promise to call you.', uk_ex: 'Обіцяю тобі зателефонувати.', ru_ex: 'Обещаю тебе позвонить.' },
  remember: { ipa: '/rɪˈmembə/', pos: 'verb', uk: 'пам’ятати, згадувати', ru: 'помнить, вспоминать', example: 'I remember my first day at school.', uk_ex: 'Я пам’ятаю свій перший день у школі.', ru_ex: 'Я помню свой первый день в школе.' },
  succeed: { ipa: '/səkˈsiːd/', pos: 'verb', uk: 'досягати успіху', ru: 'добиваться успеха', example: 'If you work hard, you will succeed.', uk_ex: 'Якщо наполегливо працюватимеш, досягнеш успіху.', ru_ex: 'Если будешь усердно работать, добьёшься успеха.' },
  surprise: { ipa: '/səˈpraɪz/', pos: 'noun', uk: 'сюрприз, здивування', ru: 'сюрприз, удивление', example: 'The party was a big surprise.', uk_ex: 'Вечірка стала великим сюрпризом.', ru_ex: 'Вечеринка стала большим сюрпризом.' },
  weather: { ipa: '/ˈweðə/', pos: 'noun', uk: 'погода', ru: 'погода', example: 'The weather is sunny today.', uk_ex: 'Сьогодні сонячна погода.', ru_ex: 'Сегодня солнечная погода.' },
  win: { ipa: '/wɪn/', pos: 'verb', uk: 'перемагати, вигравати', ru: 'побеждать, выигрывать', example: 'Our team wants to win the cup.', uk_ex: 'Наша команда хоче виграти кубок.', ru_ex: 'Наша команда хочет выиграть кубок.' },
  worry: { ipa: '/ˈwʌri/', pos: 'verb', uk: 'хвилюватися', ru: 'волноваться', example: 'Don’t worry, everything is fine.', uk_ex: 'Не хвилюйся, усе гаразд.', ru_ex: 'Не волнуйся, всё в порядке.' },
};
